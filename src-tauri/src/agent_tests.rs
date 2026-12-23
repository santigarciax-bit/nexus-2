//! Atom's tools: what they may touch, what they ask about first, and what happens when the answer is no.
use super::tests::{fake, Fake};
use super::*;
use crate::agent::{Ask, Gate, Work};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// A fresh folder of this test's own, removed afterwards.
struct Dir(PathBuf);
impl Dir {
    fn new(name: &str) -> Dir {
        let p = std::env::temp_dir().join(format!("atom-tools-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        Dir(fs::canonicalize(&p).unwrap())
    }
    fn text(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.0.join(name)).ok()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn says(text: &str) -> (u16, &'static str, String) {
    (200, "", json!({"choices": [{"message": {"content": text}}]}).to_string())
}

fn calls(name: &str, args: Value) -> (u16, &'static str, String) {
    says(&format!("<tool>{}</tool>", json!({"name": name, "args": args})))
}

/// What Atom was sent, request by request.
fn sent(service: &Fake) -> Vec<Value> {
    service.seen.lock().unwrap().iter().filter_map(|r| r.split_once("\r\n\r\n").and_then(|(_, body)| serde_json::from_str(body).ok())).collect()
}

fn last_message(body: &Value) -> String {
    let c = &body["messages"].as_array().unwrap().last().unwrap()["content"];
    c.as_str().map(String::from).unwrap_or_else(|| c[0]["text"].as_str().unwrap_or("").to_string())
}

fn app(service: &Fake, folder: Option<&Dir>) -> Mutex<Connection> {
    let db = Connection::open_in_memory().unwrap();
    init_db(&db).unwrap();
    let set = |k: &str, v: &str| db.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2", params![k, v]).unwrap();
    set("connectors_auto", "0");
    set("atom_url", &service.url);
    if let Some(f) = folder {
        set("atom_folder", &f.0.to_string_lossy());
    }
    Mutex::new(db)
}

fn with_folder(content: &str) -> Turn {
    Turn { content: content.into(), work: Work { folder: true, computer: false }, ..Turn::default() }
}

/// Presses Allow (true) or Don't allow (false) on each question, in order, and keeps the questions.
struct Person {
    asked: Arc<Mutex<Vec<Ask>>>,
    done: Arc<AtomicBool>,
}
impl Person {
    fn answering(gate: &Arc<Gate>, answers: &[bool]) -> Person {
        let (gate, mut answers) = (gate.clone(), answers.to_vec().into_iter());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let done = Arc::new(AtomicBool::new(false));
        let (log, finished) = (asked.clone(), done.clone());
        std::thread::spawn(move || {
            let mut last = 0;
            while !finished.load(Ordering::SeqCst) {
                if let Some(ask) = gate.state().ask {
                    if ask.id != last {
                        last = ask.id;
                        log.lock().unwrap().push(ask.clone());
                        gate.answer(ask.id, answers.next().unwrap_or(false));
                    }
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        Person { asked, done }
    }
    fn questions(&self) -> Vec<Ask> {
        self.asked.lock().unwrap().clone()
    }
}
impl Drop for Person {
    fn drop(&mut self) {
        self.done.store(true, Ordering::SeqCst);
    }
}

fn run(db: &Mutex<Connection>, gate: &Gate, turn: Turn) -> CmdResult<ChatReply> {
    tauri::async_runtime::block_on(run_turn(db, &reqwest::Client::new(), gate, turn))
}

// ---------- which folder, and staying inside it ----------

#[test]
fn folders_that_hold_the_system_or_everything_are_refused() {
    let d = Dir::new("folders");
    let home = d.0.join("home");
    let system = d.0.join("system");
    for p in [home.join("Documents/Atom"), home.join(".ssh"), system.join("sub")] {
        fs::create_dir_all(p).unwrap();
    }
    let check = |p: &std::path::Path| folder::check_folder(&p.to_string_lossy(), &[system.clone()], &home);
    assert!(check(&home.join("Documents/Atom")).is_ok());
    assert!(check(&home.join("Documents")).is_ok());
    for bad in [home.clone(), d.0.clone(), home.join(".ssh"), system.clone(), system.join("sub"), home.join("missing")] {
        assert!(check(&bad).is_err(), "{bad:?} must be refused");
    }
    let drive = std::path::Path::new(if cfg!(windows) { "C:\\" } else { "/" });
    assert!(check(drive).is_err());
    assert!(folder::check_folder("", &[], &home).is_err());
}

#[test]
fn a_path_cannot_leave_the_folder() {
    let d = Dir::new("escape");
    let root = d.0.join("root");
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::write(d.0.join("secret.txt"), "secret").unwrap();
    for good in ["", "a.txt", "sub/b.txt", "new/deeper/c.txt", "./sub"] {
        assert!(folder::inside(&root, good).is_ok(), "{good}");
    }
    let outside = d.0.join("secret.txt");
    for bad in ["..", "../secret.txt", "sub/../../secret.txt", &outside.to_string_lossy(), "a.txt:hidden", "CON", "sub/nul.txt"] {
        assert!(folder::inside(&root, bad).is_err(), "{bad}");
    }
    #[cfg(windows)]
    {
        // A junction inside the folder that points outside it (needs no special rights).
        let link = root.join("link");
        let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&d.0).output().unwrap();
        assert!(made.status.success());
        assert!(folder::inside(&root, "link/secret.txt").is_err());
        fs::remove_dir(&link).unwrap();
    }
}

#[test]
fn files_are_listed_read_written_and_moved() {
    let d = Dir::new("files");
    folder::write(&d.0, "notes/a.txt", "one\ntwo").unwrap();
    assert_eq!(folder::read_text(&d.0, "notes/a.txt").unwrap(), "one\ntwo");
    assert!(folder::list(&d.0, "").unwrap().contains("notes/"));
    assert!(folder::list(&d.0, "notes").unwrap().contains("a.txt"));
    let change = folder::preview_write(&d.0, "notes/a.txt", "one\nthree").unwrap();
    assert!(change.contains("- two") && change.contains("+ three"), "{change}");
    assert!(folder::preview_write(&d.0, "new.txt", "hi").unwrap().contains("New file"));
    folder::move_item(&d.0, "notes/a.txt", "b.txt").unwrap();
    assert_eq!(d.text("b.txt").as_deref(), Some("one\ntwo"));
    fs::write(d.0.join("c.txt"), "keep").unwrap();
    assert!(folder::move_item(&d.0, "b.txt", "c.txt").is_err(), "a move must not replace a file");
    assert_eq!(d.text("c.txt").as_deref(), Some("keep"));
    fs::write(d.0.join("bin.dat"), [0u8, 159, 146, 150]).unwrap();
    assert!(folder::read_text(&d.0, "bin.dat").is_err());
}

#[test]
fn a_command_runs_in_the_folder_and_cannot_run_forever() {
    let d = Dir::new("command");
    fs::write(d.0.join("here.txt"), "x").unwrap();
    let list = if cfg!(windows) { "Get-ChildItem -Name" } else { "ls" };
    assert!(folder::run_command(&d.0, list, Duration::from_secs(30)).unwrap().contains("here.txt"));
    let sleep = if cfg!(windows) { "Start-Sleep 30" } else { "sleep 30" };
    let started = std::time::Instant::now();
    assert!(folder::run_command(&d.0, sleep, Duration::from_secs(2)).unwrap_err().contains("stopped"));
    assert!(started.elapsed() < Duration::from_secs(15));
}

/// Leaves one small file in the Recycle Bin, so it is only run by hand: cargo test recycle -- --ignored
#[test]
#[ignore]
fn a_deleted_file_goes_to_the_recycle_bin() {
    let d = Dir::new("recycle");
    fs::write(d.0.join("atom-recycle-test.txt"), "x").unwrap();
    folder::recycle(&d.0, "atom-recycle-test.txt").unwrap();
    assert!(d.text("atom-recycle-test.txt").is_none());
    assert!(folder::recycle(&d.0, "").is_err(), "never the folder itself");
}

// ---------- asking first ----------

#[test]
fn a_change_happens_only_after_allow() {
    for allow in [false, true] {
        let d = Dir::new(&format!("ask-{allow}"));
        let service = fake(vec![calls("write_file", json!({"path": "a.txt", "content": "hello"})), says("Done.")]);
        let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
        let person = Person::answering(&gate, &[allow]);
        let reply = run(&db, &gate, with_folder("write a file")).unwrap();
        let asked = person.questions();
        assert_eq!(asked.len(), 1);
        assert!(asked[0].detail.contains("a.txt") && asked[0].detail.contains("hello"));
        assert_eq!(d.text("a.txt").is_some(), allow);
        assert_eq!(reply.message.content.contains("Wrote a.txt"), allow, "{}", reply.message.content);
        let back = last_message(&sent(&service)[1]);
        assert_eq!(back.contains("did not allow"), !allow);
        assert_eq!(sent(&service)[0]["search"], json!(false), "a message about the person's files is not searched for on the web");
        assert!(back.contains("write a file"), "the request stays in what Atom reads");
    }
}

#[test]
fn deleting_moving_and_running_are_asked_about() {
    let d = Dir::new("ask-rest");
    fs::write(d.0.join("a.txt"), "x").unwrap();
    let command = if cfg!(windows) { "New-Item made.txt" } else { "touch made.txt" };
    let service = fake(vec![
        calls("delete_file", json!({"path": "a.txt"})),
        calls("move_file", json!({"from": "a.txt", "to": "b.txt"})),
        calls("run_command", json!({"command": command})),
        says("Nothing was changed."),
    ]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let person = Person::answering(&gate, &[false, false, false]);
    run(&db, &gate, with_folder("tidy up")).unwrap();
    assert_eq!(person.questions().len(), 3);
    assert!(d.text("a.txt").is_some() && d.text("b.txt").is_none() && d.text("made.txt").is_none());
}

#[test]
fn reading_needs_no_yes_and_nothing_is_searched() {
    let d = Dir::new("read");
    fs::write(d.0.join("a.txt"), "the code is 1234").unwrap();
    let service = fake(vec![calls("read_file", json!({"path": "a.txt"})), says("It says 1234.")]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let person = Person::answering(&gate, &[]);
    run(&db, &gate, with_folder("what does a.txt say?")).unwrap();
    assert!(person.questions().is_empty());
    let bodies = sent(&service);
    assert_eq!(bodies[0]["search"], json!(false));
    assert_eq!(bodies[1]["search"], json!(false));
    assert!(last_message(&bodies[1]).contains("the code is 1234"));
}

#[test]
fn without_the_folder_switched_on_there_are_no_file_tools() {
    let d = Dir::new("off");
    let service = fake(vec![calls("write_file", json!({"path": "a.txt", "content": "x"})), says("ok")]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let person = Person::answering(&gate, &[true]);
    run(&db, &gate, Turn { content: "hi".into(), ..Turn::default() }).unwrap();
    assert!(person.questions().is_empty() && d.text("a.txt").is_none());
    let system = sent(&service)[0]["messages"][0]["content"].as_str().unwrap().to_string();
    assert!(!system.contains("write_file"));
    assert!(system.contains("Use my folder"), "Atom can tell the person where to switch it on");
    assert!(sent(&service)[0].get("search").is_none(), "with no tools switched on, web search works as before");
}

#[test]
fn a_broken_tool_request_is_sent_back_instead_of_shown() {
    let d = Dir::new("broken");
    let service = fake(vec![says("<tool>{\"name\": \"read_file\", oops</tool>"), says("Sorry, here is the answer.")]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let reply = run(&db, &gate, with_folder("hi")).unwrap();
    assert_eq!(reply.message.content, "Sorry, here is the answer.");
}

#[test]
fn a_long_task_stops_after_twelve_steps_and_keeps_the_request() {
    let d = Dir::new("long");
    let service = fake((0..20).map(|_| calls("list_files", json!({}))).collect());
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let reply = run(&db, &gate, with_folder("count my files")).unwrap();
    assert!(reply.message.content.contains("12 steps"), "{}", reply.message.content);
    let bodies = sent(&service);
    assert_eq!(bodies.len(), 13);
    let last = bodies.last().unwrap()["messages"].as_array().unwrap().clone();
    assert!(last.len() <= 13, "Atom keeps 12 turns besides the instructions: {}", last.len());
    assert!(last.iter().any(|m| m["content"].as_str().is_some_and(|c| c == "count my files")));
}

#[test]
fn stop_ends_the_task_while_a_question_waits() {
    let d = Dir::new("stop");
    let service = fake(vec![calls("write_file", json!({"path": "a.txt", "content": "x"})), says("never asked for")]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let stopper = gate.clone();
    std::thread::spawn(move || {
        while stopper.state().ask.is_none() {
            std::thread::sleep(Duration::from_millis(5));
        }
        stopper.stop();
    });
    let reply = run(&db, &gate, with_folder("write")).unwrap();
    assert!(reply.message.content.contains("Stopped"), "{}", reply.message.content);
    assert!(d.text("a.txt").is_none());
    assert_eq!(sent(&service).len(), 1);
}

#[test]
fn a_change_stays_on_record_when_atom_fails_afterwards() {
    let d = Dir::new("fails");
    let service = fake(vec![calls("write_file", json!({"path": "a.txt", "content": "x"})), (500, "", "{}".into())]);
    let (db, gate) = (app(&service, Some(&d)), Arc::new(Gate::new()));
    let _person = Person::answering(&gate, &[true]);
    let reply = run(&db, &gate, with_folder("write")).unwrap();
    assert!(reply.message.content.contains("Wrote a.txt"), "{}", reply.message.content);
}

// ---------- pictures ----------

fn picture_service() -> Fake {
    fake(vec![(200, "", json!({"data": [{"b64_json": "iVBORw0KGgo="}]}).to_string())])
}

fn draws_with(db: &Mutex<Connection>, service: &Fake) {
    for (k, v) in [("img_mode", "compat"), ("img_url", service.url.as_str()), ("img_model", "m")] {
        db.lock().unwrap().execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2", params![k, v]).unwrap();
    }
}

#[test]
fn a_picture_atom_makes_is_shown_under_its_reply() {
    let (service, pictures) = (fake(vec![calls("make_picture", json!({"prompt": "a red fox"})), says("Here is your fox.")]), picture_service());
    let db = app(&service, None);
    draws_with(&db, &pictures);
    let gate = Arc::new(Gate::new());
    let person = Person::answering(&gate, &[]);
    let reply = run(&db, &gate, Turn { content: "draw a fox".into(), ..Turn::default() }).unwrap();
    assert!(person.questions().is_empty());
    assert_eq!(sent(&service)[1]["search"], json!(false), "what a tool said is never searched for");
    assert_eq!(reply.message.content, "Here is your fox.");
    assert_eq!(reply.message.attachments.len(), 1);
    assert_eq!(reply.message.attachments[0].mime, "image/png");
    let gallery: i64 = db.lock().unwrap().query_row("SELECT COUNT(*) FROM images", [], |r| r.get(0)).unwrap();
    assert_eq!(gallery, 1);
}

#[test]
fn after_reading_a_file_a_picture_request_needs_a_yes() {
    let d = Dir::new("leak");
    fs::write(d.0.join("a.txt"), "private words").unwrap();
    let service = fake(vec![calls("read_file", json!({"path": "a.txt"})), calls("make_picture", json!({"prompt": "private words"})), says("No picture then.")]);
    let pictures = picture_service();
    let db = app(&service, Some(&d));
    draws_with(&db, &pictures);
    let gate = Arc::new(Gate::new());
    let person = Person::answering(&gate, &[false]);
    let reply = run(&db, &gate, with_folder("draw what a.txt says")).unwrap();
    assert!(person.questions()[0].detail.contains("private words"));
    assert!(reply.message.attachments.is_empty() && pictures.seen.lock().unwrap().is_empty());
}

#[test]
fn voice_has_no_local_tools() {
    let d = Dir::new("voice");
    let service = fake(vec![says("hi")]);
    let (db, gate) = (app(&service, Some(&d)), Gate::new());
    run(&db, &gate, Turn { voice: true, ..with_folder("hi") }).unwrap();
    let system = sent(&service)[0]["messages"][0]["content"].as_str().unwrap().to_string();
    assert!(!system.contains("write_file") && !system.contains("make_picture"));
}

#[test]
fn a_request_tagged_with_the_tools_own_name_is_read_too() {
    use crate::agent::{parse, Parsed};
    let known = ["read_file", "delete_file"];
    let read = parse("<read_file>{\"path\":\"a.txt\"}</read_file>", &known);
    assert!(matches!(read, Parsed::Call(name, args) if name == "read_file" && args["path"] == "a.txt"));
    assert!(matches!(parse("<delete_file>{\"path\":\"a\"}</delete_file>\nDone!", &known), Parsed::Call(..)));
    assert!(matches!(parse("<delete_file>{\"path\": oops</delete_file>", &known), Parsed::Bad(_)));
    assert!(matches!(parse("Use the <read_file> tool for that.", &known), Parsed::None));
    // Quoted from a file or a message, after other words: not a request.
    assert!(matches!(parse("The file says:\n<delete_file>{\"path\":\"a\"}</delete_file>", &known), Parsed::None));
    assert!(matches!(parse("<b>{\"a\":1}</b>", &known), Parsed::None));
}
