//! Backend behaviour, driven through the real send path against a stand-in AI service on this computer.
use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::Arc;

pub(crate) struct Fake {
    pub url: String,
    pub seen: Arc<Mutex<Vec<String>>>,
}

/// Answers each request with the next (status, extra header lines, body) and keeps what it was sent.
pub(crate) fn fake(replies: Vec<(u16, &'static str, String)>) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    std::thread::spawn(move || {
        for (status, headers, body) in replies {
            let Ok((mut s, _)) = listener.accept() else { return };
            let mut data = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = s.read(&mut buf).unwrap_or(0);
                if n == 0 {
                    break;
                }
                data.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&data);
                if let Some(end) = text.find("\r\n\r\n") {
                    let length = text[..end].lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                    if data.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            log.lock().unwrap().push(String::from_utf8_lossy(&data).into_owned());
            let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
    });
    Fake { url, seen }
}

fn says(text: &str) -> (u16, &'static str, String) {
    (200, "", json!({"choices": [{"message": {"content": text}}]}).to_string())
}

fn broken() -> (u16, &'static str, String) {
    (500, "", json!({"error": {"message": "service is down"}}).to_string())
}

fn set(db: &Connection, key: &str, value: &str) {
    db.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2", params![key, value]).unwrap();
}

/// A fresh database in Advanced mode, with the given keyless services set up.
fn app_db(services: &[(&str, &str)]) -> Mutex<Connection> {
    let db = Connection::open_in_memory().unwrap();
    init_db(&db).unwrap();
    set(&db, "mode", "advanced");
    set(&db, "connectors_auto", "0");
    for (service, url) in services {
        set(&db, &format!("url_{service}"), url);
        set(&db, &format!("model_{service}"), "test-model");
    }
    Mutex::new(db)
}

fn turn(content: &str) -> Turn {
    Turn { content: content.into(), provider: "auto".into(), ..Turn::default() }
}

fn send(db: &Mutex<Connection>, turn: Turn) -> CmdResult<ChatReply> {
    tauri::async_runtime::block_on(run_turn(None, db, &reqwest::Client::new(), &|_| None, turn))
}

fn count(db: &Mutex<Connection>, table: &str) -> i64 {
    db.lock().unwrap().query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
}

fn text_of(db: &Mutex<Connection>, sql: &str) -> String {
    db.lock().unwrap().query_row(sql, [], |r| r.get(0)).unwrap()
}

// ---------- sending ----------

#[test]
fn a_failed_first_message_leaves_no_ghost_chat() {
    let service = fake(vec![broken()]);
    let db = app_db(&[("custom1", &service.url)]);
    assert!(send(&db, turn("hello")).is_err());
    assert_eq!((count(&db, "conversations"), count(&db, "messages")), (0, 0));
}

#[test]
fn a_failed_message_leaves_an_existing_chat_as_it_was() {
    let service = fake(vec![says("hi"), broken()]);
    let db = app_db(&[("custom1", &service.url)]);
    let chat = send(&db, turn("hello")).unwrap().conversation_id;
    assert!(send(&db, Turn { conversation_id: Some(chat), ..turn("again") }).is_err());
    assert_eq!((count(&db, "conversations"), count(&db, "messages")), (1, 2));
}

#[test]
fn a_plug_in_command_is_shown_as_typed_while_the_ai_gets_the_full_text() {
    let service = fake(vec![says("short version"), says("sure")]);
    let db = app_db(&[("custom1", &service.url)]);
    let expanded = "Summarize the following in a few clear bullet points:\n\nthe long text";
    let chat = send(&db, Turn { shown: Some("/summarize the long text".into()), ..turn(expanded) }).unwrap().conversation_id;
    assert_eq!(text_of(&db, "SELECT title FROM conversations"), "/summarize the long text");
    assert_eq!(text_of(&db, "SELECT content FROM messages WHERE role='user'"), "/summarize the long text");
    send(&db, Turn { conversation_id: Some(chat), ..turn("thanks") }).unwrap();
    let seen = service.seen.lock().unwrap();
    assert!(seen[0].contains("Summarize the following"));
    assert!(seen[1].contains("Summarize the following"), "later turns still tell the AI what was asked");
}

fn agent_with(db: &Mutex<Connection>, service: &str) -> i64 {
    let db = db.lock().unwrap();
    db.execute("INSERT INTO agents(name,role,instructions,provider) VALUES('Test','Helper','',?1)", [service]).unwrap();
    db.last_insert_rowid()
}

#[test]
fn an_agent_whose_service_is_not_set_up_uses_another() {
    let service = fake(vec![says("answered by the other one")]);
    let db = app_db(&[("custom1", &service.url)]);
    let agent = agent_with(&db, "openrouter");
    let reply = send(&db, Turn { agent_id: Some(agent), ..turn("hello") }).expect("falls back");
    assert_eq!(reply.message.provider.as_deref(), Some("custom1"));
}

#[test]
fn an_agent_whose_service_is_set_up_never_sends_the_chat_elsewhere() {
    let mine = fake(vec![broken()]);
    let other = fake(vec![says("should not be asked")]);
    let db = app_db(&[("custom1", &mine.url), ("custom2", &other.url)]);
    let agent = agent_with(&db, "custom1");
    assert!(send(&db, Turn { agent_id: Some(agent), ..turn("private") }).is_err());
    assert!(other.seen.lock().unwrap().is_empty());
}

#[test]
fn choosing_a_service_that_is_not_set_up_says_so() {
    let db = app_db(&[]);
    let e = send(&db, Turn { provider: "openrouter".into(), ..turn("hello") }).err().unwrap();
    assert!(e.contains("isn't set up"), "{e}");
}

#[test]
fn an_older_database_is_brought_up_to_date_and_keeps_its_chats() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE conversations(id INTEGER PRIMARY KEY, title TEXT NOT NULL, created TEXT NOT NULL DEFAULT (datetime('now')));
         CREATE TABLE messages(id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
           role TEXT NOT NULL, content TEXT NOT NULL, provider TEXT, created TEXT NOT NULL DEFAULT (datetime('now')));
         INSERT INTO conversations(id,title) VALUES(1,'old chat');
         INSERT INTO messages(conversation_id,role,content) VALUES(1,'user','hello');",
    )
    .unwrap();
    init_db(&db).unwrap();
    init_db(&db).unwrap(); // the next start changes nothing
    let messages = load_messages(&db, 1).unwrap();
    assert_eq!(model_text(&db, &messages[0]), "hello");
    assert!(db.prepare("SELECT sent FROM messages").is_ok());
}

// ---------- saved keys and service addresses ----------

/// Saves each address in turn and lists the keys that were removed on the way.
fn removed_keys(setting: &str, addresses: &[&str]) -> Vec<String> {
    let db = app_db(&[]);
    let removed = std::cell::RefCell::new(Vec::new());
    let forget = |name: &str| {
        removed.borrow_mut().push(name.to_string());
        Ok(true)
    };
    for address in addresses {
        save_address(&db.lock().unwrap(), setting, address, &forget).unwrap();
    }
    removed.into_inner()
}

#[test]
fn a_saved_key_is_removed_when_its_address_moves_to_another_site() {
    for (setting, key) in [("url_custom1", "custom1"), ("url_custom2", "custom2"), ("cloud_url", "nexai"), ("img_url", "image")] {
        assert_eq!(removed_keys(setting, &["https://openrouter.ai/api/v1", "https://api.groq.com/openai/v1"]), [key], "{setting}");
    }
}

#[test]
fn clearing_an_address_removes_its_key_so_the_next_address_never_gets_it() {
    assert_eq!(removed_keys("url_custom2", &["https://openrouter.ai/api/v1", "", "https://api.groq.com/openai/v1"]), ["custom2"]);
}

#[test]
fn another_port_or_plain_http_counts_as_another_site() {
    assert_eq!(removed_keys("url_custom1", &["http://localhost:1234/v1", "http://localhost:5678/v1"]), ["custom1"]);
    assert_eq!(removed_keys("url_custom1", &["https://localhost/v1", "http://localhost/v1"]), ["custom1"]);
}

#[test]
fn a_key_stays_for_a_first_address_or_a_change_on_the_same_site() {
    let same = ["https://openrouter.ai/api/v1", "https://openrouter.ai/api/v2/", "https://OpenRouter.ai:443/api/v2"];
    assert_eq!(removed_keys("url_custom2", &same), Vec::<String>::new());
}

#[test]
fn the_address_is_unchanged_when_the_old_key_cannot_be_removed_or_the_new_one_is_refused() {
    let db = app_db(&[("custom2", "https://openrouter.ai/api/v1")]);
    let db = db.lock().unwrap();
    let locked = |_: &str| Err("the key store is locked".to_string());
    assert!(save_address(&db, "url_custom2", "https://api.groq.com/openai/v1", &locked).is_err());
    let untouched = |name: &str| -> CmdResult<bool> { panic!("removed {name} for a refused address") };
    assert!(save_address(&db, "url_custom2", "http://example.com/v1", &untouched).is_err());
    assert_eq!(read_setting(&db, "url_custom2"), "https://openrouter.ai/api/v1");
}

// ---------- knowledge base ----------

fn note(db: &Connection, title: &str, content: &str) {
    db.execute("INSERT INTO notes(title,content) VALUES(?1,?2)", params![title, content]).unwrap();
}

#[test]
fn everyday_words_alone_pull_no_notes() {
    let db = app_db(&[]);
    let db = db.lock().unwrap();
    note(&db, "Dinner", "This is what we do about dinner with them.");
    assert_eq!(knowledge_context(&db, "what is this about?"), "");
}

#[test]
fn short_terms_find_their_note() {
    let db = app_db(&[]);
    let db = db.lock().unwrap();
    note(&db, "Taxes", "IVA is charged at 16 percent.");
    assert!(knowledge_context(&db, "¿cuánto es el IVA?").contains("16 percent"));
}

#[test]
fn text_far_down_a_long_note_is_found() {
    let db = app_db(&[]);
    let db = db.lock().unwrap();
    let long = "Filler line with nothing useful.\n".repeat(200) + "The greenhouse password hint is pineapple.\n";
    note(&db, "House", &long);
    assert!(knowledge_context(&db, "greenhouse hint").contains("pineapple"));
}

#[test]
fn a_follow_up_question_keeps_the_notes_of_the_one_before() {
    let service = fake(vec![says("two years"), says("it covers parts")]);
    let db = app_db(&[("custom1", &service.url)]);
    note(&db.lock().unwrap(), "Warranty", "The warranty lasts two years and covers parts.");
    let first = Turn { use_knowledge: true, ..turn("how long is the warranty?") };
    let chat = send(&db, first).unwrap().conversation_id;
    send(&db, Turn { conversation_id: Some(chat), use_knowledge: true, ..turn("tell me more about that") }).unwrap();
    let seen = service.seen.lock().unwrap();
    assert!(seen[1].contains("Relevant notes"), "the second request carries the note");
}

// ---------- safety ----------

#[test]
fn web_hooks_may_only_use_https_or_http_on_this_computer() {
    for ok in ["https://hooks.example.com/x", "http://localhost:5000/a", "http://127.0.0.1/a"] {
        assert!(safe_url(ok), "{ok}");
    }
    for bad in ["http://localhost.evil.test/x", "http://127.0.0.1.evil.test", "http://localhost@evil.test", "http://example.com", "ftp://localhost", "nonsense", ""] {
        assert!(!safe_url(bad), "{bad}");
    }
}

#[test]
fn service_addresses_in_settings_follow_the_same_rule() {
    assert_eq!(service_url("https://api.example.com/v1/"), Ok("https://api.example.com/v1".to_string()));
    assert_eq!(service_url("http://localhost:11434/v1"), Ok("http://localhost:11434/v1".to_string()));
    assert_eq!(service_url(""), Ok(String::new()));
    assert!(service_url("http://localhost.evil.test/v1").is_err());
    assert!(service_url("http://127.0.0.1@evil.test/v1").is_err());
}

#[test]
fn a_web_hook_is_not_redirected_onto_plain_http() {
    let service = fake(vec![(307, "Location: http://example.invalid/take\r\n", String::new())]);
    let e = tauri::async_runtime::block_on(send_hook(&service.url, "hook", "private words")).err().unwrap();
    assert!(e.contains("307"), "stopped at the redirect instead of following it: {e}");
}

#[test]
fn a_web_hook_reply_is_read() {
    let service = fake(vec![(200, "", r#"{"text":"done"}"#.to_string())]);
    assert_eq!(tauri::async_runtime::block_on(send_hook(&service.url, "hook", "words")), Ok("done".to_string()));
}

// ---------- voice, images, storage, plug-ins ----------

#[test]
fn sound_that_happens_to_start_with_a_bracket_is_not_taken_for_an_error() {
    assert!(looks_like_text(br#"{"error":"no credit"}"#));
    assert!(looks_like_text(b"<!DOCTYPE html><html></html>"));
    assert!(!looks_like_text(&[b'{', 0x00, 0xff, 0x7f, 0x80, 0x01]));
    assert!(!looks_like_text(&[0x10, 0x00, 0x22, 0x00]));
}

#[test]
fn every_saved_picture_can_be_listed() {
    let db = app_db(&[]);
    let db = db.lock().unwrap();
    for i in 0..65 {
        db.execute("INSERT INTO images(prompt,data,mime) VALUES(?1,x'00','image/png')", [format!("p{i}")]).unwrap();
    }
    assert_eq!(all_images(&db).unwrap().len(), 65);
}

#[test]
fn the_storage_meter_reads_the_disk_the_app_lives_on() {
    let disks = vec![
        (PathBuf::from("/"), 100, 50),
        (PathBuf::from("/snap/tool/1"), 10, 0),
        (PathBuf::from("/media/usb"), 100, 0),
    ];
    assert_eq!(storage_used(&PathBuf::from("/home/me/.local/share/nexus"), &disks), 50.0);
    assert_eq!(storage_used(&PathBuf::from("/media/usb/nexus"), &disks), 100.0);
}

#[test]
fn plug_in_names_are_measured_in_letters_and_descriptions_have_a_limit() {
    let sixty = "é".repeat(60);
    assert!(check_plugin(&sixty, "ok", "", "prompt", "x").is_ok());
    assert!(check_plugin(&(sixty.clone() + "é"), "ok", "", "prompt", "x").is_err());
    assert!(check_plugin("Name", "ok", &"d".repeat(201), "prompt", "x").is_err());
}

#[test]
fn keys_kept_in_a_file_survive_a_restart_and_can_be_removed() {
    let dir = std::env::temp_dir().join(format!("nexus-keys-{}", std::process::id()));
    let file = dir.join("no_backup").join("keys.json");
    let store = secrets::FileStore::new(file.clone());
    assert_eq!(store.get("custom1"), None);
    store.set("custom1", "one").unwrap();
    store.set("openrouter", "two").unwrap();
    store.set("custom1", "three").unwrap();
    // A new store on the same file, as after the app is opened again.
    let again = secrets::FileStore::new(file.clone());
    assert_eq!(again.get("custom1"), Some("three".into()));
    again.delete("custom1").unwrap();
    again.delete("never-saved").unwrap();
    assert_eq!(again.get("custom1"), None);
    assert_eq!(again.get("openrouter"), Some("two".into()));
    // A damaged file must not stop keys being saved for good. It is put aside, not thrown away.
    std::fs::write(&file, "{not json").unwrap();
    assert_eq!(again.get("openrouter"), None);
    again.set("custom2", "four").unwrap();
    assert_eq!(again.get("custom2"), Some("four".into()));
    assert_eq!(std::fs::read_to_string(file.with_extension("damaged.json")).unwrap(), "{not json");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn phones_always_use_your_own_keys() {
    // Basic mode needs a second hidden window, which iOS and Android do not have.
    assert_eq!(mode_for("basic", false, true), "advanced");
    assert_eq!(mode_for("", false, true), "advanced");
    assert_eq!(mode_for("basic", true, false), "basic");
    assert_eq!(mode_for("", false, false), "basic");
    assert_eq!(mode_for("", true, false), "advanced");
}
