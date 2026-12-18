use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, sync::Mutex, time::Duration};
#[cfg(desktop)]
use sysinfo::Disks;
use sysinfo::System;
use tauri::{Manager, State};

#[cfg(desktop)]
mod basic;
#[cfg(mobile)]
#[path = "basic_mobile.rs"]
mod basic;
mod feedback;
mod connectors;
mod secrets;
mod vault;
#[cfg(test)]
mod vault_tests;
#[cfg(desktop)]
mod updates;
#[cfg(mobile)]
#[path = "updates_mobile.rs"]
mod updates;
#[cfg(test)]
mod tests;

#[cfg(not(target_os = "android"))]
const SERVICE: &str = "nexus-2-desktop";
const PROVIDERS: [&str; 4] = ["nexai", "openrouter", "custom1", "custom2"];
const OPENROUTER_URL: &str = "https://openrouter.ai/api/v1";
const KNOWN_SETTINGS: [&str; 19] = [
    "mode",
    "connectors_auto", "google_client_id",
    "tts_rate", "tts_source", "tts_model", "tts_voice", "model_openrouter", "order", "cloud_url", "img_mode", "img_url", "img_model", "stt_source", "stt_model",
    "url_custom1", "model_custom1", "url_custom2", "model_custom2",
];
fn is_custom(p: &str) -> bool {
    p.starts_with("custom")
}
const SYSTEM_PROMPT: &str = "You are N.E.X.U.S., a concise, helpful personal AI assistant.";

/// Linux (WebKitGTK) blocks the microphone unless the app allows it; the window only loads this app's own pages.
#[cfg(target_os = "linux")]
fn allow_media(app: &tauri::App) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.with_webview(|wv| {
            use webkit2gtk::{PermissionRequestExt, SettingsExt, WebViewExt};
            let view = wv.inner();
            if let Some(s) = WebViewExt::settings(&view) {
                s.set_enable_media_stream(true);
            }
            view.connect_permission_request(|_, req| {
                req.allow();
                true
            });
        });
    }
}

const DEFAULT_SETTINGS: &str = include_str!("../defaults.settings.json");
const DEFAULT_KEYS: &str = include_str!(concat!(env!("OUT_DIR"), "/defaults.keys.json"));

/// The released app's identifier. A debug build given another one is a test copy.
const IDENTIFIER: &str = "dev.nexus.desktop";

/// Where an account's keys and tokens are kept: the first account has the ones saved before there
/// were accounts. A test copy never sees the real app's.
fn key_scope(identifier: &str, id: &str, first: bool) -> String {
    let test = if test_copy(identifier) { format!("{identifier}/") } else { String::new() };
    let account = if first { String::new() } else { format!("account-{id}/") };
    test + &account
}

fn test_copy(identifier: &str) -> bool {
    cfg!(debug_assertions) && !cfg!(mobile) && identifier != IDENTIFIER
}

/// The account that is signed in, if any. Until then the database is empty and has no tables.
#[derive(Default)]
struct SignedIn(Mutex<Option<vault::Open>>);

/// True for every account but the first; such accounts get a web view that keeps nothing.
#[cfg(desktop)]
fn later_account(app: &tauri::AppHandle) -> bool {
    app.state::<SignedIn>().0.lock().unwrap().as_ref().is_some_and(|a| !a.first())
}

/// Writes the signed-in account's database out if it changed.
fn flush(app: &tauri::AppHandle) -> CmdResult<()> {
    let signed_in = app.state::<SignedIn>();
    let mut account = signed_in.0.lock().unwrap();
    let Some(account) = account.as_mut() else { return Ok(()) };
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    vault::save_if_changed(account, &db).map(|_| ())
}

#[tauri::command]
fn accounts_load(state: State<AppState>) -> CmdResult<String> {
    vault::read_accounts(&state.data_dir)
}

#[tauri::command]
fn accounts_save(state: State<AppState>, text: String) -> CmdResult<()> {
    vault::write_accounts(&state.data_dir, &text)
}

/// Called once the sign-in screen has unlocked the account's key.
#[tauri::command]
fn open_account(app: tauri::AppHandle, id: String, key: Vec<u8>, first: bool) -> CmdResult<()> {
    let signed_in = app.state::<SignedIn>();
    let mut current = signed_in.0.lock().unwrap();
    if let Some(account) = current.as_ref() {
        return if account.is(&id, &key) { Ok(()) } else { Err("Close and reopen N.E.X.U.S. to switch accounts".into()) };
    }
    let state = app.state::<AppState>();
    let (mut account, db) = vault::open(&state.data_dir, &id, &key, first)?;
    init_db(&db).map_err(err)?;
    let identifier = app.config().identifier.clone();
    secrets::open_account(&id, &key, first)?;
    secrets::set_scope(key_scope(&identifier, &id, first));
    seed_defaults(&db, !test_copy(&identifier));
    vault::save(&mut account, &db)?;
    *state.db.lock().unwrap() = db;
    *current = Some(account);
    Ok(())
}

/// Sign out. The app starts again, so nothing belonging to this account carries into the next.
#[tauri::command]
fn close_account(app: tauri::AppHandle) -> CmdResult<()> {
    flush(&app)?;
    #[cfg(desktop)]
    {
        app.restart()
    }
    #[cfg(mobile)]
    {
        app.exit(0);
        Ok(())
    }
}

/// Small choices the screen keeps for each account (custom personas).
#[tauri::command]
fn prefs_load(state: State<AppState>) -> String {
    read_setting(&state.db.lock().unwrap(), "account_prefs")
}

#[tauri::command]
fn prefs_save(state: State<AppState>, text: String) -> CmdResult<()> {
    let db = state.db.lock().unwrap();
    db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('account_prefs',?1)", [text]).map_err(err)?;
    Ok(())
}

/// First run only: fills in the built-in settings (never overwriting existing ones) and any keys
/// bundled into this build (only when the credential isn't already stored).
fn seed_defaults(db: &Connection, bundled_keys: bool) {
    if db.query_row("SELECT 1 FROM settings WHERE key='defaults_applied'", [], |_| Ok(())).is_ok() {
        return;
    }
    if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(DEFAULT_SETTINGS) {
        for (k, v) in m {
            if let (true, Some(val)) = (KNOWN_SETTINGS.contains(&k.as_str()), v.as_str()) {
                let _ = db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES(?1,?2)", params![k, val]);
            }
        }
    }
    if let (true, Ok(Value::Object(m))) = (bundled_keys, serde_json::from_str::<Value>(DEFAULT_KEYS)) {
        for (name, v) in m {
            let key = v.as_str().unwrap_or("").trim().to_string();
            if (PROVIDERS.contains(&name.as_str()) || name == "image") && !key.is_empty() && get_key(&name).is_none() {
                let _ = secrets::set(&name, &key);
            }
        }
    }
    let _ = db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('defaults_applied','1')", []);
}

struct AppState {
    db: Mutex<Connection>,
    sys: Mutex<System>,
    http: reqwest::Client,
    data_dir: PathBuf,
}

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ---------- credentials (OS credential vault; never exposed to the frontend) ----------

fn valid_key_name(p: &str) -> CmdResult<()> {
    if p == "image" {
        Ok(())
    } else {
        valid_provider(p)
    }
}

fn valid_provider(p: &str) -> CmdResult<()> {
    if PROVIDERS.contains(&p) {
        Ok(())
    } else {
        Err(format!("Unknown provider: {p}"))
    }
}

fn get_key(provider: &str) -> Option<String> {
    secrets::get(provider).filter(|k| !k.trim().is_empty())
}

/// Custom endpoints count as connected once a URL is set and a key is saved. Servers on this
/// computer or the home network (Ollama, LM Studio) need no key, so for them the URL is enough.
/// (A fresh install fills in an OpenRouter URL for Cloud 2 and 3 but no key: not connected.)
fn connected(db: &Connection, p: &str) -> bool {
    if is_custom(p) {
        let url = read_setting(db, &format!("url_{p}"));
        !url.trim().is_empty() && (get_key(p).is_some() || is_local_url(&url))
    } else {
        get_key(p).is_some()
    }
}

/// True for addresses on this computer or the local network (localhost, 127.x, 10.x, 192.168.x,
/// 172.16-31.x, fe80::/fc00::, *.local, single-word names like "mypc").
fn is_local_url(url: &str) -> bool {
    let Some(host) = reqwest::Url::parse(url.trim()).ok().and_then(|u| u.host_str().map(str::to_lowercase)) else {
        return false;
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(v)) => v.is_loopback() || v.is_private() || v.is_link_local(),
        Ok(std::net::IpAddr::V6(v)) => {
            v.is_loopback() || (v.segments()[0] & 0xfe00) == 0xfc00 || (v.segments()[0] & 0xffc0) == 0xfe80
        }
        Err(_) => {
            host == "localhost"
                || host.ends_with(".localhost")
                || host.ends_with(".local")
                || host.ends_with(".lan")
                || host.ends_with(".home.arpa")
                || !host.contains('.')
        }
    }
}

#[tauri::command]
fn key_status(state: State<AppState>) -> HashMap<String, bool> {
    let db = state.db.lock().unwrap();
    let mut m: HashMap<String, bool> =
        PROVIDERS.iter().map(|p| (p.to_string(), connected(&db, p))).collect();
    m.insert("image".into(), get_key("image").is_some());
    m
}

#[tauri::command]
fn set_key(provider: String, key: String) -> CmdResult<()> {
    valid_key_name(&provider)?;
    let key = key.trim();
    if key.is_empty() {
        return Err("Key is empty".into());
    }
    secrets::set(&provider, key)
}

#[tauri::command]
fn delete_key(provider: String) -> CmdResult<()> {
    valid_key_name(&provider)?;
    secrets::delete(&provider)
}

// ---------- settings ----------

fn default_setting(key: &str) -> &'static str {
    match key {
        "order" => "nexai,openrouter,custom1,custom2",
        "connectors_auto" => "1",
        "model_openrouter" => "nvidia/nemotron-3.5-super-vl:free",
        "img_mode" => "pollinations",
        "stt_source" => "nexai",
        "tts_source" => "windows",
        "tts_rate" => "44100",
        "tts_model" => "fish-audio/s3-pro:free",
        "stt_model" => "google/gemini-2.5-flash",
        _ => "",
    }
}

fn read_setting(db: &Connection, key: &str) -> String {
    db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0))
        .unwrap_or_else(|_| default_setting(key).to_string())
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> HashMap<String, String> {
    let db = state.db.lock().unwrap();
    let mut m: HashMap<String, String> = KNOWN_SETTINGS
        .iter()
        .map(|k| (k.to_string(), read_setting(&db, k)))
        .collect();
    m.insert("mode".into(), current_mode(&db));
    // Hidden switch for the developer's own PC: shows the Remote test button. It has no setting in
    // the app (set_setting refuses it), so it is only on where it was turned on by hand.
    m
}

/// "basic" (through the Nexus website) or "advanced" (own API keys). Until the user picks one,
/// people who already have a provider set up stay in advanced. Phones are always "advanced".
fn current_mode(db: &Connection) -> String {
    let stored = read_setting(db, "mode");
    let undecided = !matches!(stored.as_str(), "basic" | "advanced");
    let has_key = undecided && PROVIDERS.iter().any(|p| get_key(p).is_some());
    mode_for(&stored, has_key, cfg!(mobile)).into()
}

fn mode_for(stored: &str, has_key: bool, mobile: bool) -> &'static str {
    match stored {
        _ if mobile => "advanced",
        "basic" => "basic",
        "advanced" => "advanced",
        _ if has_key => "advanced",
        _ => "basic",
    }
}

/// The address of an AI service as it will be saved.
fn service_url(value: &str) -> CmdResult<String> {
    let v = value.trim().trim_end_matches('/');
    if v.len() > 200 || v.contains(char::is_whitespace) {
        return Err("Invalid URL".into());
    }
    if !v.is_empty() && !safe_url(v) {
        return Err("The cloud URL must start with https://".into());
    }
    Ok(v.to_string())
}

/// Saves the address of an AI service. A saved key was meant for the site it was used with, so when the
/// address moves to another site (or is cleared) the key is removed first and never reaches the new one.
/// A first address keeps a key that was pasted before it. Returns true if a key was removed.
fn save_address(db: &Connection, setting: &str, value: &str, forget: &dyn Fn(&str) -> CmdResult<bool>) -> CmdResult<bool> {
    let v = service_url(value)?;
    let key = match setting {
        "url_custom1" => "custom1",
        "url_custom2" => "custom2",
        "cloud_url" => "nexai",
        "img_url" => "image",
        _ => return Err("Unknown setting".into()),
    };
    // Scheme, host and port; the path may change freely.
    let site = |u: &str| reqwest::Url::parse(u).ok().map(|u| u.origin().ascii_serialization());
    let old = read_setting(db, setting);
    let removed = !old.is_empty() && site(&old) != site(&v) && forget(key)?;
    db.execute(
        "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
        params![setting, v],
    )
    .map_err(err)?;
    Ok(removed)
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> CmdResult<bool> {
    let value = value.trim().to_string();
    if !KNOWN_SETTINGS.contains(&key.as_str()) {
        return Err("Unknown setting".into());
    }
    if key == "cloud_url" || key == "img_url" || key.starts_with("url_custom") {
        let forget = |name: &str| -> CmdResult<bool> {
            let had = get_key(name).is_some();
            if had {
                delete_key(name.to_string())?;
            }
            Ok(had)
        };
        return save_address(&state.db.lock().unwrap(), &key, &value, &forget);
    }
    if key == "stt_source" && !["nexai", "openrouter", "custom1", "custom2"].contains(&value.as_str()) {
        return Err("Invalid speech source".into());
    }
    if key == "tts_rate" && !value.parse::<u32>().is_ok_and(|r| (8000..=48000).contains(&r)) {
        return Err("Sample rate must be between 8000 and 48000".into());
    }
    if key == "tts_source" && value != "windows" && value != "openrouter" {
        return Err("Invalid voice source".into());
    }
    if key == "mode" && value != "basic" && value != "advanced" {
        return Err("Invalid mode".into());
    }
    if key == "img_mode" && value != "pollinations" && value != "compat" {
        return Err("Invalid image mode".into());
    }
    if (value.is_empty() && !key.starts_with("model_custom") && key != "img_model" && key != "tts_voice") || value.len() > 200 {
        return Err("Invalid value".into());
    }
    state
        .db
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value],
        )
        .map_err(err)?;
    Ok(false)
}

// ---------- conversations ----------

#[derive(Serialize, Clone)]
struct Message {
    id: i64,
    role: String,
    content: String,
    provider: Option<String>,
    created: String,
    attachments: Vec<AttachmentMeta>,
}

#[derive(Serialize, Clone)]
struct AttachmentMeta {
    id: i64,
    name: String,
    mime: String,
}

/// A picture or text file the user attached, as sent by the app (`data` is base64).
#[derive(Deserialize)]
struct AttachmentIn {
    name: String,
    mime: String,
    data: String,
}

const MAX_ATTACHMENTS: usize = 6;
const MAX_IMAGE_BYTES: usize = 8_000_000;
const MAX_TEXT_BYTES: usize = 400_000;
const MAX_FILE_CHARS: usize = 40_000;
const IMAGE_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/webp", "image/gif"];

#[derive(Serialize)]
struct Conversation {
    id: i64,
    title: String,
    created: String,
    agent_id: Option<i64>,
}

#[tauri::command]
fn list_conversations(state: State<AppState>) -> CmdResult<Vec<Conversation>> {
    let db = state.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT id,title,created,agent_id FROM conversations ORDER BY id DESC")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Conversation { id: r.get(0)?, title: r.get(1)?, created: r.get(2)?, agent_id: r.get(3)? })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

fn load_messages(db: &Connection, conv: i64) -> CmdResult<Vec<Message>> {
    let mut st = db
        .prepare("SELECT id,role,content,provider,created FROM messages WHERE conversation_id=?1 ORDER BY id")
        .map_err(err)?;
    let rows = st
        .query_map([conv], |r| {
            Ok(Message {
                id: r.get(0)?,
                role: r.get(1)?,
                content: r.get(2)?,
                provider: r.get(3)?,
                created: r.get(4)?,
                attachments: vec![],
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    let mut rows = rows;
    for m in &mut rows {
        m.attachments = attachments_of(db, m.id)?;
    }
    Ok(rows)
}

fn attachments_of(db: &Connection, message: i64) -> CmdResult<Vec<AttachmentMeta>> {
    let mut st = db.prepare("SELECT id,name,mime FROM attachments WHERE message_id=?1 ORDER BY id").map_err(err)?;
    let rows = st
        .query_map([message], |r| Ok(AttachmentMeta { id: r.get(0)?, name: r.get(1)?, mime: r.get(2)? }))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

/// What the AI reads for a message: the text, plus the contents of attached text files.
/// Pictures are only mentioned here; the newest message's pictures are sent separately.
fn model_text(db: &Connection, m: &Message) -> String {
    // A plug-in command is stored as typed, with the text the AI was given beside it.
    let text = db.query_row("SELECT sent FROM messages WHERE id=?1", [m.id], |r| r.get::<_, Option<String>>(0)).ok().flatten().unwrap_or_else(|| m.content.clone());
    let mut out = if text.trim().is_empty() && !m.attachments.is_empty() { "(no text, see the attachment)".to_string() } else { text };
    for a in &m.attachments {
        if IMAGE_TYPES.contains(&a.mime.as_str()) {
            out.push_str(&format!("
[Picture attached: {}]", a.name));
        } else if let Ok(data) = db.query_row("SELECT data FROM attachments WHERE id=?1", [a.id], |r| r.get::<_, Vec<u8>>(0)) {
            let text = String::from_utf8_lossy(&data);
            let shown: String = text.chars().take(MAX_FILE_CHARS).collect();
            let cut = if shown.len() < text.len() { "
[…file cut short]" } else { "" };
            out.push_str(&format!("

[Attached file: {}]
{}{}
[End of file]", a.name, shown, cut));
        }
    }
    out
}

/// The picture shown in the chat, as a data URL.
#[tauri::command]
fn get_attachment(state: State<AppState>, id: i64) -> CmdResult<String> {
    let db = state.db.lock().unwrap();
    let (mime, data): (String, Vec<u8>) = db
        .query_row("SELECT mime,data FROM attachments WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?;
    Ok(format!("data:{mime};base64,{}", B64.encode(data)))
}

#[tauri::command]
fn get_messages(state: State<AppState>, conversation_id: i64) -> CmdResult<Vec<Message>> {
    load_messages(&state.db.lock().unwrap(), conversation_id)
}

#[tauri::command]
fn delete_conversation(state: State<AppState>, conversation_id: i64) -> CmdResult<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM conversations WHERE id=?1", [conversation_id])
        .map_err(err)?;
    Ok(())
}

// ---------- provider calls ----------

fn short(s: &str) -> String {
    s.chars().take(300).collect()
}

/// Pictures attached to one message of the history: (mime type, base64 data) pairs.
struct Pics<'a> {
    at: usize,
    items: &'a [(String, String)],
}

/// Calls the provider; if the AI answers with a `<tool>` request, runs that read-only connector
/// tool and lets the AI continue (up to 5 lookups), so any provider can use connectors.
async fn call_with_tools(
    http: &reqwest::Client,
    provider: &str,
    model: &str,
    key: &str,
    system: &str,
    history: &[(String, String)],
    client_id: &str,
    voice: bool,
    pics: &Pics<'_>,
) -> Result<String, String> {
    let tools_on = system.contains("TOOLS (read-only");
    let mut hist = history.to_vec();
    let mut used: Vec<&'static str> = vec![];
    loop {
        let text = call_provider(http, provider, model, key, system, &hist, pics).await?;
        if tools_on && used.len() < 5 {
            if let Some((name, args)) = connectors::parse_call(&text) {
                let out = connectors::run(http, client_id, &name, &args).await;
                let label = connectors::pretty(&name);
                if !used.contains(&label) {
                    used.push(label);
                }
                hist.push(("assistant".into(), text));
                hist.push(("user".into(), connectors::tool_result_message(&name, &out)));
                continue;
            }
        }
        let mut reply = if tools_on { connectors::strip_call(&text) } else { text };
        if reply.is_empty() {
            reply = "I couldn't finish that lookup.".into();
        }
        if !used.is_empty() && !voice {
            reply.push_str(&format!("\n\n(Used {})", used.join(", ")));
        }
        return Ok(reply);
    }
}

async fn call_provider(
    http: &reqwest::Client,
    provider: &str,
    model: &str,
    key: &str,
    system: &str,
    history: &[(String, String)],
    pics: &Pics<'_>,
) -> Result<String, String> {
    if provider == "nexai" {
        return call_cloud(http, model, key, system, history, pics).await;
    }
    if provider == "openrouter" {
        return call_compat(http, OPENROUTER_URL, model, key, system, history, pics).await;
    }
    if is_custom(provider) {
        // For custom endpoints `model` carries "<url>, newline, <model>".
        let (url, m) = model.split_once('\n').unwrap_or((model, ""));
        return call_compat(http, url, m, key, system, history, pics).await;
    }
    Err("Unknown provider".into())
}

/// Any OpenAI-compatible chat endpoint (OpenRouter, Groq, Together, Ollama's /v1, ...).
/// `base` is the API root, e.g. https://api.groq.com/openai/v1 or http://localhost:11434/v1.
async fn call_compat(
    http: &reqwest::Client,
    base: &str,
    model: &str,
    key: &str,
    system: &str,
    history: &[(String, String)],
    pics: &Pics<'_>,
) -> Result<String, String> {
    if base.is_empty() || model.is_empty() {
        return Err("set both a URL and a model in Settings".into());
    }
    let mut msgs = vec![json!({"role": "system", "content": system})];
    msgs.extend(history.iter().enumerate().map(|(i, (r, c))| {
        if i == pics.at && !pics.items.is_empty() {
            let mut parts = vec![json!({"type": "text", "text": c})];
            parts.extend(pics.items.iter().map(|(mime, b64)| json!({"type": "image_url", "image_url": {"url": format!("data:{mime};base64,{b64}")}})));
            json!({"role": r, "content": parts})
        } else {
            json!({"role": r, "content": c})
        }
    }));
    let mut req = http.post(format!("{base}/chat/completions"));
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    let resp = req
        .timeout(Duration::from_secs(120))
        .json(&json!({"model": model, "messages": msgs}))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e.without_url()))?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = body.pointer("/error/message").and_then(Value::as_str).unwrap_or("request failed");
        return Err(format!("HTTP {}: {}", status.as_u16(), short(msg)));
    }
    body.pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .filter(|t| !t.trim().is_empty())
        .map(String::from)
        .ok_or_else(|| "empty response".to_string())
}

/// NexAi Cloud (your own Cloudflare Worker). `base` is the service URL; `token` is this
/// device's token from /v1/register. The service holds the Gemini key and runs the agent
/// (memory + reminders); it streams Gemini-style SSE which we collect into one reply.
async fn call_cloud(
    http: &reqwest::Client,
    base: &str,
    token: &str,
    system: &str,
    history: &[(String, String)],
    pics: &Pics<'_>,
) -> Result<String, String> {
    if base.is_empty() {
        return Err("no cloud URL set (Settings → NexAi Cloud)".into());
    }
    let contents: Vec<Value> = history
        .iter()
        .enumerate()
        .map(|(i, (r, c))| {
            let mut parts = vec![json!({"text": c})];
            if i == pics.at {
                parts.extend(pics.items.iter().map(|(mime, b64)| json!({"inlineData": {"mimeType": mime, "data": b64}})));
            }
            json!({"role": if r == "user" {"user"} else {"model"}, "parts": parts})
        })
        .collect();
    // The service only accepts the first 2000 characters of the system prompt.
    let system: String = system.chars().take(2000).collect();
    let resp = http
        .post(format!("{base}/v1/chat"))
        .bearer_auth(token)
        .timeout(Duration::from_secs(120))
        .json(&json!({"system": system, "contents": contents, "agent": true}))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e.without_url()))?;
    let status = resp.status();
    let body = resp.text().await.map_err(err)?;
    if !status.is_success() {
        if status.as_u16() == 401 {
            return Err("device token rejected — use Reconnect in Settings".into());
        }
        let msg = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| v["message"].as_str().or(v["error"].as_str()).map(String::from))
            .unwrap_or_else(|| "request failed".into());
        return Err(format!("HTTP {}: {}", status.as_u16(), short(&msg)));
    }
    let text: String = body
        .lines()
        .filter_map(|l| l.strip_prefix("data:"))
        .filter_map(|d| serde_json::from_str::<Value>(d.trim()).ok())
        .filter_map(|v| {
            v.pointer("/candidates/0/content/parts")
                .and_then(Value::as_array)
                .map(|p| p.iter().filter_map(|x| x["text"].as_str()).collect::<String>())
        })
        .collect();
    if text.trim().is_empty() { Err("empty response".into()) } else { Ok(text) }
}

#[tauri::command]
async fn cloud_connect(state: State<'_, AppState>) -> CmdResult<()> {
    let base = read_setting(&state.db.lock().unwrap(), "cloud_url");
    if base.is_empty() {
        return Err("Enter your NexAi Cloud URL first".into());
    }
    let resp = state
        .http
        .post(format!("{base}/v1/register"))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("Could not reach the service: {}", e.without_url()))?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let m = body["message"].as_str().unwrap_or("registration failed");
        return Err(format!("HTTP {}: {}", status.as_u16(), short(m)));
    }
    let token = body["token"].as_str().ok_or("The service did not return a token — is this the NexAi Cloud URL?")?;
    secrets::set("nexai", token)
}

#[derive(Serialize)]
struct ChatReply {
    conversation_id: i64,
    message: Message,
}

fn save_reply(db: &Mutex<Connection>, conv: i64, text: &str, provider: &str) -> CmdResult<ChatReply> {
    let db = db.lock().unwrap();
    db.execute(
        "INSERT INTO messages(conversation_id,role,content,provider) VALUES(?1,'assistant',?2,?3)",
        params![conv, text, provider],
    )
    .map_err(err)?;
    let id = db.last_insert_rowid();
    let message = load_messages(&db, conv)?
        .into_iter()
        .find(|m| m.id == id)
        .ok_or("message missing")?;
    Ok(ChatReply { conversation_id: conv, message })
}

/// One message to be answered. `content` is what the AI reads; `shown` is what the person typed when that
/// differs (a plug-in command).
#[derive(Default)]
struct Turn {
    conversation_id: Option<i64>,
    content: String,
    shown: Option<String>,
    provider: String,
    agent_id: Option<i64>,
    use_knowledge: bool,
    voice: bool,
    style: Option<String>,
    attachments: Vec<AttachmentIn>,
}

/// Looks up the saved key of a service.
type Keys = dyn Fn(&str) -> Option<String> + Sync;

#[tauri::command]
async fn send_message(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: Option<i64>,
    content: String,
    provider: String,
    agent_id: Option<i64>,
    use_knowledge: bool,
    voice: Option<bool>,
    style: Option<String>,
    attachments: Option<Vec<AttachmentIn>>,
    shown: Option<String>,
) -> CmdResult<ChatReply> {
    let voice = voice.unwrap_or(false);
    let attachments = attachments.unwrap_or_default();
    let turn = Turn { conversation_id, content, shown, provider, agent_id, use_knowledge, voice, style, attachments };
    run_turn(Some(&app), &state.db, &state.http, &get_key, turn).await
}

async fn run_turn(app: Option<&tauri::AppHandle>, db: &Mutex<Connection>, http: &reqwest::Client, keys: &Keys, turn: Turn) -> CmdResult<ChatReply> {
    let Turn { conversation_id, content, shown, provider, agent_id, use_knowledge, voice, style, attachments } = turn;
    let content = content.trim().to_string();
    if content.is_empty() && attachments.is_empty() {
        return Err("Message is empty".into());
    }
    // Check every attachment before anything is saved: (name, mime, bytes, base64).
    if attachments.len() > MAX_ATTACHMENTS {
        return Err(format!("You can attach up to {MAX_ATTACHMENTS} files per message."));
    }
    let mut files: Vec<(String, String, Vec<u8>, String)> = vec![];
    for a in attachments {
        let name: String = a.name.chars().filter(|c| !c.is_control()).take(120).collect();
        let bytes = B64.decode(a.data.trim()).map_err(|_| format!("{name}: the file could not be read"))?;
        if IMAGE_TYPES.contains(&a.mime.as_str()) {
            if bytes.len() > MAX_IMAGE_BYTES {
                return Err(format!("{name} is too big (pictures up to 8 MB)."));
            }
            files.push((name, a.mime, bytes, a.data.trim().to_string()));
        } else {
            if bytes.len() > MAX_TEXT_BYTES {
                return Err(format!("{name} is too big (text files up to 400 KB)."));
            }
            if std::str::from_utf8(&bytes).is_err() {
                return Err(format!("{name} isn't a text file. Pictures and text-based files are supported."));
            }
            files.push((name, "text/plain".into(), bytes, String::new()));
        }
    }

    // A plug-in command: the chat keeps what was typed, the AI reads what it expands to.
    let typed = shown.map(|s| s.trim().to_string()).filter(|s| !s.is_empty() && *s != content);
    let sent = typed.as_ref().map(|_| content.clone());
    let shown = typed.unwrap_or_else(|| content.clone());
    let new_chat = conversation_id.is_none();

    // Save the user message and gather history + settings (no lock held across awaits).
    let (conv, message_id, history, order, models, system, preferred) = {
        let db = db.lock().unwrap();
        if files.iter().any(|f| IMAGE_TYPES.contains(&f.1.as_str())) && current_mode(&db) == "basic" {
            return Err("Pictures need Advanced mode (Settings → Advanced) and an AI model that can see them. Text files work in Basic mode.".into());
        }
        let conv = match conversation_id {
            Some(id) => id,
            None => {
                let title: String = if shown.is_empty() { files.first().map(|f| f.0.clone()).unwrap_or_default() } else { shown.clone() }.chars().take(48).collect();
                db.execute(
                    "INSERT INTO conversations(title,agent_id) VALUES(?1,?2)",
                    params![title, agent_id],
                )
                .map_err(err)?;
                db.last_insert_rowid()
            }
        };
        // The conversation's own agent wins over the request's.
        let conv_agent: Option<i64> = db
            .query_row("SELECT agent_id FROM conversations WHERE id=?1", [conv], |r| r.get(0))
            .map_err(err)?;
        let mut system = SYSTEM_PROMPT.to_string();
        let mut preferred: Option<String> = None;
        // Agents are off in Basic mode: the website only ever answers as Nexus.
        if let Some(aid) = conv_agent.filter(|_| current_mode(&db) != "basic") {
            if let Ok((name, role, instr, pref)) = db.query_row(
                "SELECT name,role,instructions,provider FROM agents WHERE id=?1",
                [aid],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)),
            ) {
                system = format!("Your name is {name}. You are {name}, the {role} agent in this app. Whenever you introduce yourself or are asked who or what you are, answer as {name}. Never call yourself N.E.X.U.S. or Nexus.\n{instr}");
                preferred = Some(pref);
            }
        }
        if voice {
            system.push_str("

The user is talking to you by voice and your reply will be read aloud. Answer in one to three short, natural sentences. No markdown, lists, emojis or links.");
        }
        if voice {
            if let Some(s) = &style {
                let s: String = s.chars().filter(|c| !c.is_control()).take(400).collect();
                if !s.trim().is_empty() {
                    system.push_str("\n\nVoice personality (stay in this character while keeping answers short): ");
                    system.push_str(s.trim());
                }
            }
        }
        if read_setting(&db, "connectors_auto") == "1" {
            system.push_str(&connectors::tool_prompt());
        }
        if use_knowledge {
            let mut ctx = knowledge_context(&db, &shown);
            if ctx.is_empty() {
                // A follow-up such as "tell me more" has nothing to match on: use the question before it too.
                let before: Option<String> = db.query_row("SELECT content FROM messages WHERE conversation_id=?1 AND role='user' ORDER BY id DESC LIMIT 1", [conv], |r| r.get(0)).ok();
                if let Some(before) = before {
                    ctx = knowledge_context(&db, &format!("{before} {shown}"));
                }
            }
            if !ctx.is_empty() {
                system.push_str(
                    "\n\nRelevant notes from the user's knowledge base (use them when helpful, and say when you rely on them):\n",
                );
                system.push_str(&ctx);
            }
        }
        db.execute(
            "INSERT INTO messages(conversation_id,role,content,sent) VALUES(?1,'user',?2,?3)",
            params![conv, shown, sent],
        )
        .map_err(err)?;
        let message_id = db.last_insert_rowid();
        for (name, mime, bytes, _) in &files {
            db.execute(
                "INSERT INTO attachments(message_id,name,mime,data) VALUES(?1,?2,?3,?4)",
                params![message_id, name, mime, bytes],
            )
            .map_err(err)?;
        }
        let all = load_messages(&db, conv)?;
        let start = all.len().saturating_sub(30);
        let history: Vec<(String, String)> = all[start..]
            .iter()
            .map(|m| (m.role.clone(), model_text(&db, m)))
            .collect();
        let order = read_setting(&db, "order");
        let models: HashMap<String, String> = PROVIDERS
            .iter()
            .map(|p| {
                let v = if *p == "nexai" {
                    read_setting(&db, "cloud_url")
                } else if is_custom(p) {
                    format!("{}\n{}", read_setting(&db, &format!("url_{p}")), read_setting(&db, &format!("model_{p}")))
                } else {
                    read_setting(&db, &format!("model_{p}"))
                };
                (p.to_string(), v)
            })
            .collect();
        (conv, message_id, history, order, models, system, preferred)
    };

    let result: CmdResult<ChatReply> = async {

    // Basic mode: relay through the website instead of calling a provider.
    let basic_prefix = {
        let db = db.lock().unwrap();
        (current_mode(&db) == "basic").then(|| {
            let mut prefix = String::new();
            // `system` starts with the default prompt; anything else (agent, notes, voice) is worth passing on.
            let extra = system.strip_prefix(SYSTEM_PROMPT).unwrap_or(&system).split("\n\nTOOLS (read-only").next().unwrap_or("").trim();
            if !extra.is_empty() {
                prefix.push_str(&format!("[Instructions for this chat: {extra}]"));
            }
            if history.len() > 1 {
                let earlier: Vec<String> = history[..history.len() - 1].iter().rev().take(6).rev()
                    .map(|(r, c)| format!("{}: {}", if r == "user" { "Me" } else { "You" }, c.chars().take(400).collect::<String>()))
                    .collect();
                prefix.push_str(&format!("\n\n[Earlier in this chat:\n{}]", earlier.join("\n")));
            }
            prefix
        })
    };
    if let Some(prefix) = basic_prefix {
        let question = history.last().map(|h| h.1.clone()).unwrap_or_else(|| content.clone());
        let text = basic::ask(app.ok_or("Basic mode needs the app window")?, conv, &prefix, &question).await?;
        return save_reply(db, conv, &text, "basic");
    }

    // A service counts as set up the same way the app shows it as connected.
    let ready = |p: &str| {
        if is_custom(p) {
            let url = models[p].split('\n').next().unwrap_or("");
            !url.is_empty() && (keys(p).is_some() || is_local_url(url))
        } else {
            keys(p).is_some()
        }
    };
    let candidates = candidates(&provider, preferred.as_deref(), &order, &ready)?;

    let pictures: Vec<(String, String)> = files.iter().filter(|f| IMAGE_TYPES.contains(&f.1.as_str())).map(|f| (f.1.clone(), f.3.clone())).collect();
    let pics = Pics { at: history.len().saturating_sub(1), items: &pictures };
    let client_id = read_setting(&db.lock().unwrap(), "google_client_id");
    let mut errors = vec![];
    for p in candidates {
        let key = match keys(&p) {
            Some(k) => k,
            // Custom endpoints may need no key (e.g. a local Ollama); they only need a URL.
            None if is_custom(&p) && !models[&p].starts_with('\n') => String::new(),
            None => {
                if provider != "auto" {
                    return Err(format!("{p} isn't set up. Add it in Settings."));
                }
                continue;
            }
        };
        match call_with_tools(http, &p, &models[&p], &key, &system, &history, &client_id, voice, &pics).await {
            Ok(text) => return save_reply(db, conv, &text, &p),
            Err(e) => errors.push(format!("{p}: {e}")),
        }
    }
    if errors.is_empty() {
        Err("No API keys configured. Set up NexAi Cloud or a Cloud 2/3 service in Settings.".into())
    } else {
        let hint = if pictures.is_empty() { "" } else { "  (Pictures need an AI model that can see them. Pick one in Settings, for example a model with “vl” or “vision” in its name.)" };
        Err(format!("All providers failed — {}{hint}", errors.join(" | ")))
    }
    }
    .await;
    if result.is_err() {
        unsend(&db.lock().unwrap(), conv, message_id, new_chat);
    }
    result
}

/// Takes back a message that got no answer, so that sending it again does not leave it in the chat twice,
/// and a first message that failed does not leave an empty chat behind.
fn unsend(db: &Connection, conv: i64, message_id: i64, new_chat: bool) {
    let _ = if new_chat {
        db.execute("DELETE FROM conversations WHERE id=?1", [conv])
    } else {
        db.execute("DELETE FROM messages WHERE id=?1", [message_id])
    };
}

/// Which services to try, in order. A service picked for this message is the only one. An agent's own
/// service is the only one too when it is set up (a private model must never hand the chat to another);
/// when it is not set up, the usual order is used instead.
fn candidates(requested: &str, preferred: Option<&str>, order: &str, ready: &dyn Fn(&str) -> bool) -> CmdResult<Vec<String>> {
    if requested != "auto" {
        valid_provider(requested)?;
        return Ok(vec![requested.to_string()]);
    }
    if let Some(p) = preferred.filter(|p| PROVIDERS.contains(p) && ready(p)) {
        return Ok(vec![p.to_string()]);
    }
    let mut v: Vec<String> = order.split(',').map(|s| s.trim().to_string()).filter(|p| PROVIDERS.contains(&p.as_str())).collect();
    for p in PROVIDERS {
        if !v.iter().any(|x| x == p) {
            v.push(p.to_string());
        }
    }
    Ok(v)
}

// ---------- knowledge base ----------

#[derive(Serialize)]
struct Note {
    id: i64,
    title: String,
    content: String,
    created: String,
}

const MAX_NOTE: usize = 200_000;

/// The little words of English and Spanish: on their own they say nothing about which note is meant.
const COMMON_WORDS: &str = "a an the and or but if so of to in on at by for from with about as is are am be was were been it its this that these those there here \
what which who when where why how do does did can could should would will may might must not no any some all more most than then too very just also into over \
me my we us our you your he she his her him they them their tell say please know like want need get give show let \
de la el los las un una unos unas que qué como cómo cuando cuándo cuanto cuánto donde dónde cual cuál por para con sin sobre entre en es son ser estar está están \
fue era se lo le les te nos mi tu su sus mis tus al del este esta esto estos estas ese esa eso esos esas más mas pero muy ya sí si hay tengo tiene dime favor";

/// Notes are matched and quoted in pieces of at most this many characters.
const CHUNK: usize = 2500;

fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase)
}

/// The same word, allowing a plural ending.
fn same_word(a: &str, b: &str) -> bool {
    let plural = |one: &str, many: &str| one.len() >= 3 && (many.strip_suffix('s') == Some(one) || many.strip_suffix("es") == Some(one));
    a == b || plural(a, b) || plural(b, a)
}

/// Cuts a note into pieces, at line ends where possible.
fn chunks(content: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut size = 0;
    for line in content.split_inclusive('\n') {
        let mut rest = line;
        while !rest.is_empty() {
            if size > 0 && size + rest.chars().count() > CHUNK {
                out.push(String::new());
                size = 0;
            }
            let cut = rest.char_indices().nth(CHUNK).map_or(rest.len(), |(i, _)| i);
            if let Some(piece) = out.last_mut() {
                piece.push_str(&rest[..cut]);
            }
            size += rest[..cut].chars().count();
            rest = &rest[cut..];
        }
    }
    out
}

/// The pieces of notes that share the most words with the question (up to 3).
fn knowledge_context(db: &Connection, query: &str) -> String {
    let common: HashSet<&str> = COMMON_WORDS.split_whitespace().collect();
    let mut wanted: Vec<String> = words(query).filter(|w| w.chars().count() >= 2 && !common.contains(w.as_str())).collect();
    wanted.sort();
    wanted.dedup();
    if wanted.is_empty() {
        return String::new();
    }
    let Ok(mut st) = db.prepare("SELECT title,content FROM notes ORDER BY id") else { return String::new() };
    let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else {
        return String::new();
    };
    let mut scored: Vec<(usize, String, String)> = vec![];
    for (title, content) in rows.flatten() {
        let in_title: Vec<String> = words(&title).collect();
        for piece in chunks(&content) {
            let here: HashSet<String> = words(&piece).chain(in_title.iter().cloned()).collect();
            let score = wanted.iter().filter(|w| here.iter().any(|h| same_word(w, h))).count();
            if score > 0 {
                scored.push((score, title.clone(), piece));
            }
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0));
    scored.into_iter().take(3).map(|(_, t, c)| format!("### {t}\n{c}\n\n")).collect()
}

#[tauri::command]
fn list_notes(state: State<AppState>) -> CmdResult<Vec<Note>> {
    let db = state.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT id,title,content,created FROM notes ORDER BY id DESC")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| Ok(Note { id: r.get(0)?, title: r.get(1)?, content: r.get(2)?, created: r.get(3)? }))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
fn save_note(state: State<AppState>, id: Option<i64>, title: String, content: String) -> CmdResult<()> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Title is empty".into());
    }
    if content.len() > MAX_NOTE {
        return Err("Note is too large (200 KB max)".into());
    }
    let db = state.db.lock().unwrap();
    match id {
        Some(id) => db.execute("UPDATE notes SET title=?1,content=?2 WHERE id=?3", params![title, content, id]),
        None => db.execute("INSERT INTO notes(title,content) VALUES(?1,?2)", params![title, content]),
    }
    .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn delete_note(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.db.lock().unwrap().execute("DELETE FROM notes WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

// ---------- agents ----------

#[derive(Serialize)]
struct Agent {
    id: i64,
    name: String,
    role: String,
    instructions: String,
    provider: String,
}

#[tauri::command]
fn list_agents(state: State<AppState>) -> CmdResult<Vec<Agent>> {
    let db = state.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT id,name,role,instructions,provider FROM agents ORDER BY id")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Agent { id: r.get(0)?, name: r.get(1)?, role: r.get(2)?, instructions: r.get(3)?, provider: r.get(4)? })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
fn save_agent(
    state: State<AppState>,
    id: Option<i64>,
    name: String,
    role: String,
    instructions: String,
    provider: String,
) -> CmdResult<()> {
    let (name, role) = (name.trim(), role.trim());
    if name.is_empty() || role.is_empty() {
        return Err("Name and role are required".into());
    }
    if instructions.len() > 20_000 {
        return Err("Instructions are too long".into());
    }
    if provider != "auto" {
        valid_provider(&provider)?;
    }
    let db = state.db.lock().unwrap();
    match id {
        Some(id) => db.execute(
            "UPDATE agents SET name=?1,role=?2,instructions=?3,provider=?4 WHERE id=?5",
            params![name, role, instructions, provider, id],
        ),
        None => db.execute(
            "INSERT INTO agents(name,role,instructions,provider) VALUES(?1,?2,?3,?4)",
            params![name, role, instructions, provider],
        ),
    }
    .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn delete_agent(state: State<AppState>, id: i64) -> CmdResult<()> {
    // Conversations keep their history; agent_id is nulled by ON DELETE SET NULL.
    state.db.lock().unwrap().execute("DELETE FROM agents WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

// ---------- images ----------

#[derive(Serialize)]
struct ImageMeta {
    id: i64,
    prompt: String,
    created: String,
}

const MAX_IMG: usize = 12_000_000;

async fn download_image(req: reqwest::RequestBuilder) -> Result<(Vec<u8>, String), String> {
    let resp = req
        .timeout(Duration::from_secs(120))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e.without_url()))?;
    let status = resp.status();
    let mime = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    let bytes = resp.bytes().await.map_err(err)?;
    if !status.is_success() {
        return Err(format!("HTTP {}: {}", status.as_u16(), short(&String::from_utf8_lossy(&bytes))));
    }
    if !mime.starts_with("image/") {
        return Err(format!("the service did not return an image ({})", short(&String::from_utf8_lossy(&bytes))));
    }
    Ok((bytes.to_vec(), mime))
}

#[tauri::command]
async fn generate_image(state: State<'_, AppState>, prompt: String) -> CmdResult<ImageMeta> {
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() || prompt.chars().count() > 500 {
        return Err("The prompt must be 1–500 characters".into());
    }
    let (mode, url, model) = {
        let db = state.db.lock().unwrap();
        (read_setting(&db, "img_mode"), read_setting(&db, "img_url"), read_setting(&db, "img_model"))
    };

    let (bytes, mime) = if mode == "compat" {
        if url.is_empty() || model.is_empty() {
            return Err("Set the image service URL and model in Settings".into());
        }
        let mut req = state
            .http
            .post(format!("{url}/images/generations"))
            .json(&json!({"model": model, "prompt": prompt, "n": 1, "size": "1024x1024"}));
        if let Some(k) = get_key("image") {
            req = req.bearer_auth(k);
        }
        let resp = req
            .timeout(Duration::from_secs(180))
            .send()
            .await
            .map_err(|e| format!("network error: {}", e.without_url()))?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let m = body.pointer("/error/message").and_then(Value::as_str).unwrap_or("request failed");
            return Err(format!("HTTP {}: {}", status.as_u16(), short(m)));
        }
        let item = body.pointer("/data/0").cloned().unwrap_or(Value::Null);
        if let Some(b) = item["b64_json"].as_str() {
            (B64.decode(b).map_err(err)?, "image/png".to_string())
        } else if let Some(u) = item["url"].as_str().filter(|u| u.starts_with("https://")) {
            download_image(state.http.get(u)).await?
        } else {
            return Err("The service returned no image".into());
        }
    } else {
        // Free, no key. The prompt is sent to image.pollinations.ai.
        let mut u = reqwest::Url::parse("https://image.pollinations.ai/prompt/").map_err(err)?;
        u.path_segments_mut().map_err(|_| "bad url")?.pop_if_empty().push(&prompt);
        u.query_pairs_mut()
            .append_pair("width", "1024")
            .append_pair("height", "1024")
            .append_pair("nologo", "true");
        download_image(state.http.get(u)).await?
    };
    if bytes.len() > MAX_IMG {
        return Err("The image is too large".into());
    }

    let db = state.db.lock().unwrap();
    db.execute("INSERT INTO images(prompt,data,mime) VALUES(?1,?2,?3)", params![prompt, bytes, mime])
        .map_err(err)?;
    let id = db.last_insert_rowid();
    let created: String = db.query_row("SELECT created FROM images WHERE id=?1", [id], |r| r.get(0)).map_err(err)?;
    Ok(ImageMeta { id, prompt, created })
}

fn all_images(db: &Connection) -> CmdResult<Vec<ImageMeta>> {
    let mut st = db
        .prepare("SELECT id,prompt,created FROM images ORDER BY id DESC")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| Ok(ImageMeta { id: r.get(0)?, prompt: r.get(1)?, created: r.get(2)? }))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
fn list_images(state: State<AppState>) -> CmdResult<Vec<ImageMeta>> {
    all_images(&state.db.lock().unwrap())
}

#[tauri::command]
fn get_image(state: State<AppState>, id: i64) -> CmdResult<String> {
    let db = state.db.lock().unwrap();
    let (data, mime): (Vec<u8>, String) = db
        .query_row("SELECT data,mime FROM images WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(err)?;
    Ok(format!("data:{mime};base64,{}", B64.encode(data)))
}

#[tauri::command]
fn delete_image(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.db.lock().unwrap().execute("DELETE FROM images WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

// ---------- speech to text (via your NexAi Cloud service) ----------

#[tauri::command]
async fn transcribe(state: State<'_, AppState>, audio_b64: String) -> CmdResult<String> {
    let (source, stt_model) = {
        let db = state.db.lock().unwrap();
        (read_setting(&db, "stt_source"), read_setting(&db, "stt_model"))
    };
    if source != "nexai" {
        // An OpenAI-compatible chat endpoint with audio input (OpenRouter + an audio-capable model).
        let url = if source == "openrouter" {
            OPENROUTER_URL.to_string()
        } else {
            read_setting(&state.db.lock().unwrap(), &format!("url_{source}"))
        };
        if url.is_empty() {
            return Err("Set up the Cloud service chosen for speech recognition in Settings".into());
        }
        let len = B64.decode(&audio_b64).map_err(err)?.len();
        if !(100..=3_000_000).contains(&len) {
            return Err("The recording is empty or too long (60 seconds max)".into());
        }
        let mut req = state.http.post(format!("{url}/chat/completions")).json(&json!({
            "model": stt_model,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": "Transcribe this audio exactly. Reply with only the words that were spoken, or nothing if there is no speech."},
                {"type": "input_audio", "input_audio": {"data": audio_b64, "format": "wav"}}
            ]}]
        }));
        if let Some(k) = get_key(&source) {
            req = req.bearer_auth(k);
        }
        let resp = req
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(|e| format!("network error: {}", e.without_url()))?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let m = body.pointer("/error/message").and_then(Value::as_str).unwrap_or("request failed");
            return Err(format!("Speech recognition failed — HTTP {}: {}", status.as_u16(), short(m)));
        }
        return Ok(body.pointer("/choices/0/message/content").and_then(Value::as_str).unwrap_or("").trim().to_string());
    }
    let base = read_setting(&state.db.lock().unwrap(), "cloud_url");
    let token = get_key("nexai");
    let (false, Some(token)) = (base.is_empty(), token) else {
        return Err("Dictation needs NexAi Cloud. Connect it in Settings.".into());
    };
    let audio = B64.decode(audio_b64).map_err(err)?;
    if audio.len() < 100 || audio.len() > 3_000_000 {
        return Err("The recording is empty or too long (60 seconds max)".into());
    }
    let resp = state
        .http
        .post(format!("{base}/v1/stt"))
        .bearer_auth(token)
        .header("content-type", "audio/wav")
        .body(audio)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e.without_url()))?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let m = body["message"].as_str().or(body["error"].as_str()).unwrap_or("request failed");
        return Err(format!("HTTP {}: {}", status.as_u16(), short(m)));
    }
    Ok(body["text"].as_str().unwrap_or("").trim().to_string())
}

// ---------- text to speech (OpenRouter /audio/speech, e.g. Fish Audio S3 Pro) ----------

/// An error page or message sent in place of sound. Raw sound can start with the same byte as one,
/// so the whole reply has to read as text.
fn looks_like_text(bytes: &[u8]) -> bool {
    matches!(bytes.first(), Some(b'{' | b'[' | b'<')) && std::str::from_utf8(bytes).is_ok_and(|t| !t.chars().any(|c| c.is_control() && !c.is_whitespace()))
}

#[tauri::command]
async fn synthesize(state: State<'_, AppState>, text: String) -> CmdResult<String> {
    let text: String = text.trim().chars().take(2000).collect();
    if text.is_empty() {
        return Err("Nothing to say".into());
    }
    let key = get_key("openrouter").ok_or("Add your OpenRouter key in Settings to use this voice")?;
    let (model, voice, rate) = {
        let db = state.db.lock().unwrap();
        (
            read_setting(&db, "tts_model"),
            read_setting(&db, "tts_voice"),
            read_setting(&db, "tts_rate").parse::<u32>().unwrap_or(44_100),
        )
    };
    // PCM is requested because it plays everywhere (MP3 needs a codec some Windows installs lack).
    let mut body = json!({"model": model, "input": text, "response_format": "pcm"});
    if !voice.is_empty() {
        body["voice"] = json!(voice);
    }
    let resp = state
        .http
        .post(format!("{OPENROUTER_URL}/audio/speech"))
        .bearer_auth(key)
        .json(&body)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| format!("network error: {}", e.without_url()))?;
    let status = resp.status();
    let ctype = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = resp.bytes().await.map_err(err)?;
    if !status.is_success() {
        let m = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.pointer("/error/message").and_then(Value::as_str).map(String::from))
            .unwrap_or_else(|| "request failed".into());
        return Err(format!("Voice service HTTP {}: {}", status.as_u16(), short(&m)));
    }
    if !ctype.starts_with("audio/") || bytes.len() > MAX_IMG {
        return Err("The voice service did not return audio".into());
    }
    let labelled_pcm = { let c = ctype.to_lowercase(); c.contains("pcm") || c.contains("l16") };
    if looks_like_text(&bytes) {
        return Err(format!("The voice service returned text, not audio: {}", short(&String::from_utf8_lossy(&bytes))));
    }
    let mime = if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" {
        "audio/wav"
    } else if labelled_pcm {
        "pcm"
    } else if bytes.starts_with(b"ID3") || (bytes.len() > 1 && bytes[0] == 0xFF && bytes[1] & 0xE0 == 0xE0) {
        "audio/mpeg"
    } else if bytes.starts_with(b"OggS") {
        "audio/ogg"
    } else if bytes.starts_with(b"fLaC") {
        "audio/flac"
    } else {
        "pcm"
    };
    if mime == "pcm" {
        // Raw 16-bit mono PCM: give it a WAV header so the web audio element can play it.
        let mut wav = Vec::with_capacity(44 + bytes.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + bytes.len() as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&rate.to_le_bytes());
        wav.extend_from_slice(&(rate * 2).to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        wav.extend_from_slice(&bytes);
        return Ok(format!("data:audio/wav;base64,{}", B64.encode(&wav)));
    }
    Ok(format!("data:{mime};base64,{}", B64.encode(&bytes)))
}

// ---------- plug-ins (declarative: prompt templates and web hooks; no code is executed) ----------

#[derive(Serialize)]
struct Plugin {
    id: i64,
    name: String,
    command: String,
    description: String,
    kind: String,
    target: String,
    enabled: bool,
}

/// Where chat text or keys may be sent: https anywhere, or plain http only to this computer.
fn safe_url(u: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(u) else { return false };
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1")),
        _ => false,
    }
}

#[tauri::command]
fn list_plugins(state: State<AppState>) -> CmdResult<Vec<Plugin>> {
    let db = state.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT id,name,command,description,kind,target,enabled FROM plugins ORDER BY id")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Plugin {
                id: r.get(0)?, name: r.get(1)?, command: r.get(2)?, description: r.get(3)?,
                kind: r.get(4)?, target: r.get(5)?, enabled: r.get::<_, i64>(6)? != 0,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

/// Checks a plug-in before it is saved; returns (name, command, description, target) tidied.
fn check_plugin(name: &str, command: &str, description: &str, kind: &str, target: &str) -> CmdResult<(String, String, String, String)> {
    let (name, command, target) = (name.trim(), command.trim().trim_start_matches('/').to_lowercase(), target.trim());
    if name.is_empty() || name.chars().count() > 60 {
        return Err("Name is required (60 characters max)".into());
    }
    if command.is_empty()
        || command.len() > 20
        || !command.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err("Command must be 1–20 characters: a–z, 0–9, - or _".into());
    }
    if kind != "prompt" && kind != "webhook" {
        return Err("Unknown plug-in type".into());
    }
    if target.is_empty() || target.len() > 4000 {
        return Err("The template or URL is required".into());
    }
    if kind == "webhook" && !safe_url(target) {
        return Err("Web hook URLs must start with https:// (or http://localhost)".into());
    }
    if description.trim().chars().count() > 200 {
        return Err("Keep the description to 200 characters".into());
    }
    Ok((name.to_string(), command, description.trim().to_string(), target.to_string()))
}

#[tauri::command]
fn save_plugin(
    state: State<AppState>,
    id: Option<i64>,
    name: String,
    command: String,
    description: String,
    kind: String,
    target: String,
) -> CmdResult<()> {
    let (name, command, description, target) = check_plugin(&name, &command, &description, &kind, &target)?;
    let db = state.db.lock().unwrap();
    match id {
        Some(id) => db.execute(
            "UPDATE plugins SET name=?1,command=?2,description=?3,kind=?4,target=?5 WHERE id=?6",
            params![name, command, description, kind, target, id],
        ),
        None => db.execute(
            "INSERT INTO plugins(name,command,description,kind,target) VALUES(?1,?2,?3,?4,?5)",
            params![name, command, description, kind, target],
        ),
    }
    .map_err(|e| if e.to_string().contains("UNIQUE") { "That command already exists".to_string() } else { err(e) })?;
    Ok(())
}

#[tauri::command]
fn set_plugin_enabled(state: State<AppState>, id: i64, enabled: bool) -> CmdResult<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE plugins SET enabled=?1 WHERE id=?2", params![enabled as i64, id])
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn delete_plugin(state: State<AppState>, id: i64) -> CmdResult<()> {
    state.db.lock().unwrap().execute("DELETE FROM plugins WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

/// Calls a web-hook plug-in: POST {"command","input"} and returns its text reply.
#[tauri::command]
async fn run_webhook(state: State<'_, AppState>, command: String, input: String) -> CmdResult<String> {
    let url: String = {
        let db = state.db.lock().unwrap();
        db.query_row(
            "SELECT target FROM plugins WHERE command=?1 AND kind='webhook' AND enabled=1",
            [&command],
            |r| r.get(0),
        )
        .map_err(|_| "No enabled web-hook plug-in with that command".to_string())?
    };
    send_hook(&url, &command, &input).await
}

/// Posts {"command","input"} to a web hook and reads its text reply.
async fn send_hook(url: &str, command: &str, input: &str) -> CmdResult<String> {
    if !safe_url(url) {
        return Err("Unsafe web-hook URL".into());
    }
    // A redirect may lead to another https address (Google Apps Script does), never onto plain http.
    let follow = reqwest::redirect::Policy::custom(|next| {
        let plain_all_along = next.previous().iter().all(|u| u.scheme() == "http");
        let to = next.url();
        let fine = next.previous().len() < 5 && safe_url(to.as_str()) && (to.scheme() == "https" || plain_all_along);
        if fine {
            next.follow()
        } else {
            next.stop()
        }
    });
    let resp = reqwest::Client::builder()
        .redirect(follow)
        .build()
        .map_err(err)?
        .post(url)
        .json(&json!({"command": command, "input": input}))
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("web hook failed: {}", e.without_url()))?;
    let status = resp.status();
    let text = resp.text().await.map_err(err)?;
    if !status.is_success() {
        return Err(format!("Web hook returned HTTP {}", status.as_u16()));
    }
    let out = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| ["text", "result", "output"].iter().find_map(|k| v[k].as_str().map(String::from)))
        .unwrap_or(text);
    Ok(out.chars().take(20_000).collect())
}

// ---------- missions ----------

#[derive(Serialize)]
struct Mission {
    id: i64,
    title: String,
    status: String,
    created: String,
}

#[tauri::command]
fn list_missions(state: State<AppState>) -> CmdResult<Vec<Mission>> {
    let db = state.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT id,title,status,created FROM missions ORDER BY id DESC")
        .map_err(err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Mission { id: r.get(0)?, title: r.get(1)?, status: r.get(2)?, created: r.get(3)? })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

#[tauri::command]
fn add_mission(state: State<AppState>, title: String) -> CmdResult<()> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Title is empty".into());
    }
    state
        .db
        .lock()
        .unwrap()
        .execute("INSERT INTO missions(title) VALUES(?1)", [title])
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn set_mission_status(state: State<AppState>, id: i64, status: String) -> CmdResult<()> {
    if !["todo", "doing", "done"].contains(&status.as_str()) {
        return Err("Invalid status".into());
    }
    state
        .db
        .lock()
        .unwrap()
        .execute("UPDATE missions SET status=?1 WHERE id=?2", params![status, id])
        .map_err(err)?;
    Ok(())
}

#[tauri::command]
fn delete_mission(state: State<AppState>, id: i64) -> CmdResult<()> {
    state
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM missions WHERE id=?1", [id])
        .map_err(err)?;
    Ok(())
}

// ---------- live stats ----------

#[derive(Serialize)]
struct Stats {
    cpu: f32,
    memory: f32,
    storage: f32,
    conversations: i64,
    messages: i64,
    missions_open: i64,
    missions_total: i64,
    providers_connected: usize,
}

#[tauri::command]
fn get_stats(state: State<AppState>) -> Stats {
    let (cpu, memory) = {
        let mut sys = state.sys.lock().unwrap();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        let mem = if sys.total_memory() > 0 {
            sys.used_memory() as f32 / sys.total_memory() as f32 * 100.0
        } else {
            0.0
        };
        (sys.global_cpu_usage(), mem)
    };
    let storage = storage_percent(&state.data_dir);

    let db = state.db.lock().unwrap();
    let count = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    Stats {
        cpu,
        memory,
        storage,
        conversations: count("SELECT COUNT(*) FROM conversations"),
        messages: count("SELECT COUNT(*) FROM messages"),
        missions_open: count("SELECT COUNT(*) FROM missions WHERE status!='done'"),
        missions_total: count("SELECT COUNT(*) FROM missions"),
        providers_connected: PROVIDERS.iter().filter(|p| connected(&db, p)).count(),
    }
}

#[cfg(desktop)]
fn storage_percent(data_dir: &Path) -> f32 {
    let disks: Vec<(PathBuf, u64, u64)> = Disks::new_with_refreshed_list().iter().map(|d| (d.mount_point().to_path_buf(), d.total_space(), d.available_space())).collect();
    storage_used(data_dir, &disks)
}

/// Phones ask the filesystem that holds the app's data: inside the iOS sandbox the list of
/// mounted disks that computers use has no usable entry, so the meter read 0%.
#[cfg(mobile)]
fn storage_percent(data_dir: &Path) -> f32 {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(data_dir.as_os_str().as_bytes()) else { return 0.0 };
    // SAFETY: an all-zero statvfs is valid, `path` is NUL-terminated, and the call only writes `stats`.
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut stats) } != 0 {
        return 0.0;
    }
    let block = stats.f_frsize as u64;
    used_percent(stats.f_blocks as u64 * block, stats.f_bavail as u64 * block)
}

/// How much of a disk is used, in percent; 0 when its size is unknown.
fn used_percent(total: u64, free: u64) -> f32 {
    if total == 0 { 0.0 } else { total.saturating_sub(free) as f32 / total as f32 * 100.0 }
}

/// How full the disk holding the app's data is: the one mounted closest above that folder.
#[cfg(desktop)]
fn storage_used(data_dir: &Path, disks: &[(PathBuf, u64, u64)]) -> f32 {
    disks
        .iter()
        .filter(|(mount, total, _)| *total > 0 && data_dir.starts_with(mount))
        .max_by_key(|(mount, _, _)| mount.components().count())
        .map_or(0.0, |(_, total, free)| used_percent(*total, *free))
}

/// Creates the tables, brings older databases up to date and adds the starter plug-ins and agents.
fn init_db(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS conversations(
           id INTEGER PRIMARY KEY, title TEXT NOT NULL, created TEXT NOT NULL DEFAULT (datetime('now')));
         CREATE TABLE IF NOT EXISTS messages(
           id INTEGER PRIMARY KEY,
           conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
           role TEXT NOT NULL, content TEXT NOT NULL, provider TEXT,
           created TEXT NOT NULL DEFAULT (datetime('now')));
         CREATE TABLE IF NOT EXISTS attachments(
           id INTEGER PRIMARY KEY,
           message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
           name TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL);
         CREATE TABLE IF NOT EXISTS missions(
           id INTEGER PRIMARY KEY, title TEXT NOT NULL,
           status TEXT NOT NULL DEFAULT 'todo', created TEXT NOT NULL DEFAULT (datetime('now')));
         CREATE TABLE IF NOT EXISTS agents(
           id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
           instructions TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT 'auto');
         CREATE TABLE IF NOT EXISTS images(
           id INTEGER PRIMARY KEY, prompt TEXT NOT NULL, data BLOB NOT NULL, mime TEXT NOT NULL,
           created TEXT NOT NULL DEFAULT (datetime('now')));
         CREATE TABLE IF NOT EXISTS plugins(
           id INTEGER PRIMARY KEY, name TEXT NOT NULL, command TEXT NOT NULL UNIQUE,
           description TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, target TEXT NOT NULL,
           enabled INTEGER NOT NULL DEFAULT 1);
         CREATE TABLE IF NOT EXISTS notes(
           id INTEGER PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
           created TEXT NOT NULL DEFAULT (datetime('now')));",
    )?;
    // Migration: conversations.agent_id (added after the first release).
    let has_agent_col = db
        .prepare("SELECT 1 FROM pragma_table_info('conversations') WHERE name='agent_id'")?
        .exists([])?;
    if !has_agent_col {
        db.execute(
            "ALTER TABLE conversations ADD COLUMN agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL",
            [],
        )?;
    }
    // Migration: what the AI was sent, when it differs from what was typed.
    let has_sent_col = db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='sent'")?.exists([])?;
    if !has_sent_col {
        db.execute("ALTER TABLE messages ADD COLUMN sent TEXT", [])?;
    }
    // Seed starter plug-ins once.
    let seeded_p: String = db
        .query_row("SELECT value FROM settings WHERE key='plugins_seeded'", [], |r| r.get(0))
        .unwrap_or_default();
    if seeded_p.is_empty() {
        for (n, c, d, t) in [
            ("Summarize", "summarize", "Summarize text in a few bullet points", "Summarize the following in a few clear bullet points:\n\n{{input}}"),
            ("Translate to English", "translate", "Translate text into English", "Translate the following into English, keeping the tone:\n\n{{input}}"),
            ("Explain simply", "explain", "Explain something in plain language", "Explain the following in simple terms, with one example:\n\n{{input}}"),
            ("Rewrite", "rewrite", "Improve clarity and tone", "Rewrite the following to be clearer and more professional, keeping the meaning:\n\n{{input}}"),
        ] {
            db.execute("INSERT INTO plugins(name,command,description,kind,target) VALUES(?1,?2,?3,'prompt',?4)", params![n, c, d, t])?;
        }
        db.execute("INSERT INTO settings(key,value) VALUES('plugins_seeded','1')", [])?;
    }
    // Seed starter agents once.
    let seeded: String = db
        .query_row("SELECT value FROM settings WHERE key='agents_seeded'", [], |r| r.get(0))
        .unwrap_or_default();
    if seeded.is_empty() {
        for (n, r, i) in [
            ("Atlas", "Research", "Research topics thoroughly. Separate facts from assumptions, state your confidence, and structure answers with short headings and bullet points."),
            ("Nova", "Creative", "Help with writing, naming and ideation. Offer several distinct options, then recommend one and say why."),
            ("Cipher", "Analysis", "Analyze data, plans and arguments rigorously. Show your reasoning step by step and call out risks and gaps."),
        ] {
            db.execute("INSERT INTO agents(name,role,instructions) VALUES(?1,?2,?3)", params![n, r, i])?;
        }
        db.execute("INSERT INTO settings(key,value) VALUES('agents_seeded','1')", [])?;
    }
    Ok(())
}

// ---------- app setup ----------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_opener::init());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            #[cfg(target_os = "android")]
            secrets::init(&dir);
            #[cfg(mobile)]
            let _ = connectors::APP.set(app.handle().clone());
            // Locked until someone signs in: `open_account` puts their database here.
            let db = Connection::open_in_memory()?;
            let mut sys = System::new();
            sys.refresh_cpu_usage();
            app.manage(basic::Relay::default());
            app.manage(SignedIn::default());
            app.manage(AppState {
                db: Mutex::new(db),
                sys: Mutex::new(sys),
                http: reqwest::Client::new(),
                data_dir: dir.clone(),
            });
            #[cfg(target_os = "linux")]
            allow_media(app);
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(1));
                if let Err(e) = flush(&handle) {
                    eprintln!("Could not save: {e}");
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == basic::LABEL {
                    // Keep the signed-in website alive in the background.
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    if let Err(e) = flush(window.app_handle()) {
                        eprintln!("Could not save: {e}");
                    }
                    window.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            accounts_load, accounts_save, open_account, close_account, prefs_load, prefs_save,
            basic::basic_status,
            feedback::open_test_machines, feedback::remote_password_request, feedback::remote_password_address, feedback::feedback_address,
            feedback::feedback_send,
            updates::update_check,
            updates::update_install,
            basic::basic_sign_in,
            key_status,
            connectors::connector_status,
            connectors::connector_set_token,
            connectors::connector_disconnect,
            connectors::cancel_sign_in,
            connectors::google_save_client,
            connectors::google_connect, connectors::github_connect,
            set_key,
            cloud_connect,
            delete_key,
            get_settings,
            set_setting,
            list_conversations,
            get_messages,
            get_attachment,
            delete_conversation,
            send_message,
            list_agents,
            save_agent,
            delete_agent,
            list_notes,
            generate_image,
            list_images,
            get_image,
            delete_image,
            transcribe,
            synthesize,
            list_plugins,
            save_plugin,
            set_plugin_enabled,
            delete_plugin,
            run_webhook,
            save_note,
            delete_note,
            list_missions,
            add_mission,
            set_mission_status,
            delete_mission,
            get_stats
        ])
        .run({
            #[allow(unused_mut)]
            let mut context = tauri::generate_context!();
            #[cfg(desktop)]
            updates::choose_install_mode(context.config_mut());
            context
        })
        .expect("error while running N.E.X.U.S.");
}
