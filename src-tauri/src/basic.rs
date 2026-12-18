//! Basic mode: no API keys. A hidden window inside the app keeps the Nexus website open,
//! types the user's question into it and reads the answer back.
//!
//! The relay window is a remote page, so it has no access to the app's commands.
use super::{err, CmdResult};
use serde_json::{json, Value};
use std::{
    sync::mpsc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const URL: &str = "https://project-nexus-ai.base44.app";
pub const LABEL: &str = "relay";
const SIGN_IN_FIRST: &str = "Basic mode needs a sign-in: open Settings → Basic and press “Sign in”.";

/// Remembers which app conversation the website is currently showing, and serialises requests.
#[derive(Default)]
pub struct Relay(tauri::async_runtime::Mutex<Option<i64>>);

// The website reads replies aloud by itself; keep the hidden window silent.
const QUIET: &str = "(()=>{HTMLMediaElement.prototype.play=function(){this.muted=true;return Promise.resolve()};if(window.speechSynthesis){window.speechSynthesis.speak=()=>{}}})();";

const STATE: &str = r#"(()=>{const p=location.pathname;return{host:location.host,login:/^\/(login|register|forgot)/.test(p),ready:!!document.querySelector('textarea')&&!!document.querySelector('button[aria-label="Send message"]')}})()"#;

// How many questions the chat shows, and the answer that follows the newest one.
const REPLY: &str = r#"(()=>{const kids=[...document.querySelectorAll('main .space-y-9 > *')];const asked=kids.filter(k=>k.classList.contains('justify-end'));const last=asked[asked.length-1];const ans=last?kids.slice(kids.indexOf(last)+1).find(k=>k.classList.contains('group')):null;if(!ans)return{asked:asked.length,text:'',done:false};const body=ans.children[1]||ans;const imgs=[...body.querySelectorAll('img')].map(i=>i.src).filter(s=>s.startsWith('https://'));const text=(body.innerText||body.textContent||'').trim();return{asked:asked.length,text:[text,...imgs].filter(Boolean).join(String.fromCharCode(10)),done:[...ans.querySelectorAll('button')].some(b=>/copy/i.test(b.textContent))}})()"#;

fn window(app: &AppHandle) -> CmdResult<WebviewWindow> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(Url::parse(URL).map_err(err)?))
        .title("Sign in to Nexus")
        .inner_size(900.0, 780.0)
        .visible(false)
        .initialization_script(QUIET)
        // The website's sign-in stays with the first account; others must not inherit it.
        .incognito(crate::later_account(app))
        .build()
        .map_err(err)
}

async fn sleep(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_millis(ms))).await;
}

async fn eval(w: &WebviewWindow, js: String) -> CmdResult<Value> {
    let (tx, rx) = mpsc::channel::<String>();
    w.eval_with_callback(js, move |r| {
        let _ = tx.send(r);
    })
    .map_err(err)?;
    let raw = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
        .await
        .map_err(err)?
        .map_err(|_| "The Nexus website did not respond".to_string())?;
    Ok(serde_json::from_str(&raw).unwrap_or(Value::Null))
}

fn on_site(state: &Value) -> bool {
    Url::parse(URL).ok().and_then(|u| u.host_str().map(String::from)).as_deref() == state["host"].as_str()
}

/// Waits until the website's chat box is available.
async fn wait_ready(w: &WebviewWindow) -> CmdResult<()> {
    let start = Instant::now();
    let mut login_seen = 0;
    while start.elapsed() < Duration::from_secs(30) {
        if let Ok(s) = eval(w, STATE.into()).await {
            if on_site(&s) && s["ready"] == true {
                return Ok(());
            }
            if on_site(&s) && s["login"] == true {
                login_seen += 1;
                if login_seen > 3 {
                    return Err(SIGN_IN_FIRST.into());
                }
            }
        }
        sleep(500).await;
    }
    Err("Couldn't load the Nexus website. Check your internet connection, then try Settings → Basic → Sign in.".into())
}

#[tauri::command]
pub async fn basic_status(app: AppHandle) -> CmdResult<bool> {
    let w = window(&app)?;
    Ok(wait_ready(&w).await.is_ok())
}

/// Shows the website so the user can sign in, and hides it again once the chat box appears.
#[tauri::command]
pub async fn basic_sign_in(app: AppHandle) -> CmdResult<()> {
    let w = window(&app)?;
    w.show().map_err(err)?;
    w.set_focus().map_err(err)?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(300) {
        sleep(1000).await;
        if !w.is_visible().unwrap_or(false) {
            return Err("Sign-in window was closed".into());
        }
        if let Ok(s) = eval(&w, STATE.into()).await {
            if on_site(&s) && s["ready"] == true {
                w.hide().map_err(err)?;
                return Ok(());
            }
        }
    }
    Err("Timed out waiting for the sign-in".into())
}

/// Starts an empty chat on the website. The site may restore an older chat a moment after
/// loading, so wait until the chat stays empty before sending anything.
async fn new_chat(w: &WebviewWindow) -> CmdResult<()> {
    let mut empty = 0;
    for _ in 0..24 {
        let asked = eval(w, REPLY.into()).await?["asked"].as_u64().unwrap_or(0);
        if asked == 0 {
            empty += 1;
            if empty >= 4 {
                return Ok(());
            }
        } else {
            empty = 0;
            eval(w, r#"(()=>{const b=document.querySelector('button[aria-label="New conversation"]');if(b)b.click();return true})()"#.into()).await?;
        }
        sleep(500).await;
    }
    Err("Couldn't start a new chat on the Nexus website".into())
}

/// Sends one question through the website and returns its answer.
/// `fresh_prefix` (instructions, earlier messages) is added only when a new website chat is started.
pub async fn ask(app: &AppHandle, conversation: i64, fresh_prefix: &str, question: &str) -> CmdResult<String> {
    let relay = app.state::<Relay>();
    let mut current = relay.0.lock().await;
    let w = window(app)?;
    wait_ready(&w).await?;

    let mut text = question.to_string();
    if *current != Some(conversation) {
        new_chat(&w).await?;
        if !fresh_prefix.trim().is_empty() {
            text = format!("{}

{}", fresh_prefix.trim(), question);
        }
    }
    let before = eval(&w, REPLY.into()).await?["asked"].as_u64().unwrap_or(0);

    // React ignores plain value assignment, so use the native setter and fire an input event.
    let fill = format!(
        "(()=>{{const t=document.querySelector('textarea');if(!t)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,{});t.dispatchEvent(new Event('input',{{bubbles:true}}));return true}})()",
        json!(text)
    );
    if eval(&w, fill).await? != json!(true) {
        return Err("The Nexus website changed: its question box wasn't found".into());
    }
    sleep(300).await;
    let sent = eval(&w, r#"(()=>{const b=document.querySelector('button[aria-label="Send message"]');if(!b||b.disabled)return false;b.click();return true})()"#.into()).await?;
    if sent != json!(true) {
        return Err("The Nexus website didn't accept the question".into());
    }

    let start = Instant::now();
    let (mut last, mut stable_since) = (String::new(), Instant::now());
    while start.elapsed() < Duration::from_secs(150) {
        sleep(700).await;
        let r = eval(&w, REPLY.into()).await?;
        if r["asked"].as_u64().unwrap_or(0) <= before {
            continue;
        }
        let now = r["text"].as_str().unwrap_or("").to_string();
        if now != last {
            last = now;
            stable_since = Instant::now();
            continue;
        }
        let quiet = stable_since.elapsed();
        if !last.is_empty() && ((r["done"] == true && quiet > Duration::from_millis(1300)) || quiet > Duration::from_secs(10)) {
            *current = Some(conversation);
            return Ok(last);
        }
    }
    *current = None;
    Err("The Nexus website took too long to answer".into())
}
