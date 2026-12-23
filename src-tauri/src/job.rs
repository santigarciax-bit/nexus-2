//! One message being answered: Atom is asked, what it requests is done (after a yes, if it changes anything),
//! and it is asked again with the result, until it answers.
use super::*;
use crate::agent::{self, Parsed};
use crate::folder;

const MAX_STEPS: usize = 12;
const MAX_LOOKUPS: usize = 5;
const COMMAND_LIMIT: Duration = Duration::from_secs(60);
const REFUSED: &str = "The person did not allow this. Do not try to do it another way; say what you would have done.";

/// (file name, mime type, bytes)
pub type Made = (String, String, Vec<u8>);

pub struct Job<'a> {
    pub db: &'a Mutex<Connection>,
    pub http: &'a reqwest::Client,
    pub gate: &'a Gate,
    pub base: String,
    pub model: String,
    pub system: String,
    pub history: Vec<(String, String)>,
    /// The new message's own pictures: (mime type, base64).
    pub pictures: Vec<(String, String)>,
    pub client_id: String,
    pub voice: bool,
    pub connectors: bool,
    pub draws: bool,
    pub folder: Option<PathBuf>,
    pub computer: bool,
}

#[derive(Default)]
struct Progress {
    /// Something private was read (accounts, files, a command's output, the screen).
    looked: bool,
    used: Vec<&'static str>,
    lookups: usize,
    /// Changes made, for the reply.
    done: Vec<String>,
    made: Vec<Made>,
    /// The picture Atom sees next: the screen, or a picture file.
    look: Option<(String, String)>,
    /// Screen pixels per screenshot pixel; 0 before the first screenshot.
    scale: f64,
}

pub struct Answer {
    pub text: String,
    pub made: Vec<Made>,
}

async fn pause(time: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(time)).await;
}

pub async fn answer(job: Job<'_>) -> Result<Answer, String> {
    let mut known = agent::names(job.draws, job.folder.is_some(), job.computer);
    if job.connectors {
        known.extend(connectors::tool_names());
    }
    let request: String = job.history.last().map(|m| m.1.chars().take(1000).collect()).unwrap_or_default();
    let mut steps: Vec<(String, String)> = vec![];
    let mut p = Progress::default();
    let mut count = 0;
    let mut busy = 0;

    let text = loop {
        if job.gate.stopped() {
            break "Stopped.".to_string();
        }
        job.gate.activity("Thinking…");
        let sent = agent::window_history(&job.history, &steps);
        let items: Vec<(String, String)> = match &p.look {
            Some(seen) => vec![seen.clone()],
            None => job.pictures.clone(),
        };
        let pics = Pics { at: sent.len().saturating_sub(1), items: &items };
        let reply = match call_atom(job.http, &job.base, &job.model, &job.system, &sent, &pics, p.looked || count > 0 || job.folder.is_some() || job.computer).await {
            Ok(reply) => reply,
            // A long task can run into the per-minute limit: wait and go on.
            Err(e) if count > 0 && busy < 3 && e.contains("HTTP 429") => {
                busy += 1;
                pause(Duration::from_secs(15)).await;
                continue;
            }
            // Something was already done: keep the message, or what happened would be hidden.
            Err(e) if !p.done.is_empty() || !p.made.is_empty() => break e,
            Err(e) => return Err(e),
        };
        if job.gate.stopped() {
            break "Stopped.".to_string();
        }
        let request_of_atom = agent::parse(&reply, &known);
        if count == MAX_STEPS && !matches!(request_of_atom, Parsed::None) {
            break format!("I stopped after {MAX_STEPS} steps. Ask me to go on if you want more.");
        }
        let result = match request_of_atom {
            Parsed::None => break if known.is_empty() { reply } else { connectors::strip_call(&reply) },
            Parsed::Bad(why) => format!("That tool request could not be used. {why} Send it again correctly, or answer without a tool."),
            Parsed::Call(name, args) => {
                let out = run_tool(&job, &mut p, &name, &args).await;
                connectors::tool_result_message(&name, &out)
            }
        };
        count += 1;
        steps.push(("assistant".into(), reply));
        steps.push(("user".into(), format!("{result}\n\nMy request was: {request}")));
    };

    let mut text = text.trim().to_string();
    if text.is_empty() {
        text = "I couldn't finish that.".into();
    }
    if !p.used.is_empty() && !job.voice {
        text.push_str(&format!("\n\n(Used {})", p.used.join(", ")));
    }
    if !p.done.is_empty() {
        text.push_str(&format!("\n\nWhat I did:\n- {}", p.done.join("\n- ")));
    }
    Ok(Answer { text, made: p.made })
}

/// The yes before a change. While Atom controls the computer the app's window is out of the way, so the
/// system's own box asks.
async fn approve(job: &Job<'_>, title: &str, detail: &str) -> bool {
    job.gate.activity("Waiting for your answer…");
    #[cfg(windows)]
    if job.computer {
        if job.gate.stopped() {
            return false;
        }
        let (t, d) = (title.to_string(), detail.to_string());
        return match tauri::async_runtime::spawn_blocking(move || computer::ask(&t, &d)).await {
            Ok(computer::Answer::Allow) => {
                pause(Duration::from_millis(500)).await; // let the box close and the other window come back
                !job.gate.stopped()
            }
            Ok(computer::Answer::Stop) => {
                job.gate.stop();
                false
            }
            _ => false,
        };
    }
    job.gate.ask(title, detail).await
}

fn word<'a>(args: &'a Value, key: &str) -> &'a str {
    args[key].as_str().unwrap_or("")
}

async fn run_tool(job: &Job<'_>, p: &mut Progress, name: &str, args: &Value) -> String {
    p.look = None;
    match tool(job, p, name, args).await {
        Ok(out) => out,
        Err(e) => format!("Error: {e}"),
    }
}

async fn tool(job: &Job<'_>, p: &mut Progress, name: &str, args: &Value) -> Result<String, String> {
    if connectors::tool_names().contains(&name) {
        if p.lookups >= MAX_LOOKUPS {
            return Err("No more look-ups for this message.".into());
        }
        p.lookups += 1;
        p.looked = true;
        let label = connectors::pretty(name);
        if !p.used.contains(&label) {
            p.used.push(label);
        }
        job.gate.activity(&format!("Looking in {label}…"));
        return Ok(connectors::run(job.http, &job.client_id, name, args).await);
    }
    if name == "make_picture" {
        let prompt = word(args, "prompt").trim().to_string();
        if prompt.is_empty() || prompt.chars().count() > 500 {
            return Err("The prompt must be 1–500 characters".into());
        }
        // The description goes to a picture service: after something private was read, that needs a yes.
        if p.looked && !approve(job, "Make a picture?", &format!("This description is sent to the picture service:\n\n{prompt}")).await {
            return Ok(REFUSED.into());
        }
        job.gate.activity("Drawing…");
        let (bytes, mime) = draw(job.db, job.http, &prompt).await?;
        let meta = save_image(job.db, &prompt, &bytes, &mime)?;
        let ext = mime.rsplit('/').next().unwrap_or("png");
        p.made.push((format!("picture-{}.{ext}", meta.id), mime, bytes));
        return Ok("The picture is made and will show under your reply.".into());
    }
    if let Some(root) = &job.folder {
        let path = word(args, "path");
        match name {
            "list_files" => {
                p.looked = true;
                job.gate.activity("Looking at the folder…");
                return folder::list(root, path);
            }
            "read_file" => {
                p.looked = true;
                job.gate.activity(&format!("Reading {path}…"));
                if let Some(picture) = folder::read_picture(root, path) {
                    let (mime, bytes) = picture?;
                    p.look = Some((mime.to_string(), B64.encode(bytes)));
                    return Ok(format!("The picture {path} is attached to this message."));
                }
                return folder::read_text(root, path);
            }
            "write_file" => {
                let content = args["content"].as_str().ok_or("Give the file's content as text.")?;
                let change = folder::preview_write(root, path, content)?;
                if !approve(job, "Atom wants to write a file", &change).await {
                    return Ok(REFUSED.into());
                }
                folder::write(root, path, content)?;
                p.done.push(format!("Wrote {path}"));
                return Ok(format!("{path} was written."));
            }
            "move_file" => {
                let (from, to) = (word(args, "from"), word(args, "to"));
                folder::existing(root, from)?;
                folder::inside(root, to)?;
                if !approve(job, "Atom wants to move a file", &format!("{from}  →  {to}")).await {
                    return Ok(REFUSED.into());
                }
                folder::move_item(root, from, to)?;
                p.done.push(format!("Moved {from} to {to}"));
                return Ok("Moved.".into());
            }
            "delete_file" => {
                let at = folder::existing(root, path)?;
                let what = if at.is_dir() { format!("The folder {path} and everything in it") } else { path.to_string() };
                if !approve(job, "Atom wants to delete", &format!("{what}\n\nIt goes to the Recycle Bin.")).await {
                    return Ok(REFUSED.into());
                }
                folder::recycle(root, path)?;
                p.done.push(format!("Deleted {path}"));
                return Ok("Deleted: it is in the Recycle Bin.".into());
            }
            "run_command" => {
                let command = word(args, "command").trim().to_string();
                if command.is_empty() || command.chars().count() > 2000 {
                    return Err("The command must be 1–2000 characters".into());
                }
                let detail = format!("It starts in {} and runs with your own rights, so it can reach other places too.\n\n{command}", folder::plain(root).display());
                if !approve(job, "Atom wants to run a command", &detail).await {
                    return Ok(REFUSED.into());
                }
                job.gate.activity("Running the command…");
                p.looked = true;
                p.done.push(format!("Ran: {}", command.lines().next().unwrap_or("").chars().take(120).collect::<String>()));
                let root = root.clone();
                return tauri::async_runtime::spawn_blocking(move || folder::run_command(&root, &command, COMMAND_LIMIT)).await.map_err(|e| e.to_string())?;
            }
            _ => {}
        }
    }
    #[cfg(windows)]
    if job.computer {
        return use_computer(job, p, name, args).await;
    }
    Err(format!("There is no tool called \"{name}\"."))
}

#[cfg(windows)]
async fn use_computer(job: &Job<'_>, p: &mut Progress, name: &str, args: &Value) -> Result<String, String> {
    if name == "screenshot" {
        job.gate.activity("Looking at the screen…");
        let shot = tauri::async_runtime::spawn_blocking(computer::screenshot).await.map_err(|e| e.to_string())??;
        p.looked = true;
        p.scale = shot.scale;
        p.look = Some(("image/png".into(), B64.encode(&shot.png)));
        return Ok(format!("This is the screen now, {}×{} pixels. It is attached to this message.", shot.width, shot.height));
    }
    // A point is given in the last screenshot's pixels.
    let point = || -> Result<(i32, i32, String), String> {
        if p.scale == 0.0 {
            return Err("Take a screenshot first.".into());
        }
        let (Some(x), Some(y)) = (args["x"].as_f64(), args["y"].as_f64()) else { return Err("Give x and y.".into()) };
        Ok(((x * p.scale).round() as i32, (y * p.scale).round() as i32, format!("{x}, {y}")))
    };
    let meant: String = word(args, "what").chars().take(100).collect();
    let meant = if meant.is_empty() { String::new() } else { format!("\nAtom says this is: {meant}") };
    match name {
        "click" => {
            let (x, y, shown) = point()?;
            let (right, double) = (word(args, "button") == "right", args["double"].as_bool() == Some(true));
            computer::point(x, y)?; // show where, before asking
            let kind = if right { "Right-click" } else if double { "Double-click" } else { "Click" };
            if !approve(job, "Atom wants to click", &format!("{kind} where the pointer is now ({shown}).{meant}")).await {
                return Ok(REFUSED.into());
            }
            computer::click(x, y, right, double)?;
            p.done.push(format!("{kind}ed at {shown}"));
        }
        "scroll" => {
            let (x, y, _) = point()?;
            computer::scroll(x, y, args["amount"].as_i64().unwrap_or(3) as i32)?;
        }
        "type_text" => {
            let text = word(args, "text").to_string();
            if text.is_empty() || text.chars().count() > 1000 {
                return Err("The text must be 1–1000 characters".into());
            }
            if !approve(job, "Atom wants to type", &format!("Type this where the cursor is:\n\n{text}")).await {
                return Ok(REFUSED.into());
            }
            computer::type_text(&text)?;
            p.done.push(format!("Typed \"{}\"", text.chars().take(60).collect::<String>()));
        }
        "press_keys" => {
            let keys = word(args, "keys").to_string();
            computer::keys_of(&keys)?;
            if !approve(job, "Atom wants to press keys", &format!("Press {keys}{meant}")).await {
                return Ok(REFUSED.into());
            }
            computer::press_keys(&keys)?;
            p.done.push(format!("Pressed {keys}"));
        }
        _ => return Err(format!("There is no tool called \"{name}\".")),
    }
    pause(Duration::from_millis(600)).await;
    Ok("Done. Take a screenshot to see what happened.".into())
}
