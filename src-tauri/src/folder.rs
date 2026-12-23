//! The one folder Atom may work in: which folders are accepted, staying inside it, and what is done there.
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_READ_CHARS: usize = 12_000;
const MAX_WRITE_BYTES: usize = 200_000;
const MAX_PREVIEW_CHARS: usize = 4_000;
const MAX_OUTPUT_CHARS: usize = 4_000;

/// A path as other Windows programs want it, without the `\\?\` that canonicalizing adds.
pub fn plain(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// The folders that hold Windows (or the system), programs and apps' private data. `home` is the person's.
pub fn guards() -> (Vec<PathBuf>, PathBuf) {
    let home = PathBuf::from(std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default());
    let mut no: Vec<PathBuf> = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].iter().filter_map(std::env::var_os).map(PathBuf::from).collect();
    if cfg!(unix) {
        no.extend(["/etc", "/usr", "/bin", "/sbin", "/var", "/System", "/Library", "/Applications"].map(PathBuf::from));
        no.push(home.join("Library"));
    }
    // The tests work in folders under Temp, which is inside AppData.
    #[cfg(not(test))]
    no.push(home.join("AppData"));
    (no, home)
}

/// Accepts a folder the person chose, unless it holds the system, private app data, or everything they have.
pub fn check_folder(path: &str, forbidden: &[PathBuf], home: &Path) -> Result<PathBuf, String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("Choose a folder for Atom first (Settings → Atom's folder).".into());
    }
    let dir = fs::canonicalize(path).map_err(|_| format!("That folder was not found: {path}"))?;
    let whole = || "Choose a folder of your own, such as one inside Documents. Atom can't be given a whole drive, your home folder, or a system folder.".to_string();
    if !dir.is_dir() || dir.parent().is_none() {
        return Err(whole());
    }
    let real = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let home = real(home);
    if home.starts_with(&dir) {
        return Err(whole());
    }
    for bad in forbidden.iter().map(|p| real(p)) {
        if dir.starts_with(&bad) || bad.starts_with(&dir) {
            return Err(whole());
        }
    }
    // Keys and settings of other programs sit in the dot-folders of the home folder.
    if let Ok(rest) = dir.strip_prefix(&home) {
        if rest.components().next().is_some_and(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
            return Err(whole());
        }
    }
    Ok(dir)
}

fn device_name(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| c.is_ascii_digit()))
}

/// Where `rel` is inside `root` (which is canonical). Refuses anything that would end up outside it.
pub fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let outside = || format!("\"{rel}\" is not a path inside the folder. Use a path relative to it.");
    let mut at = root.to_path_buf();
    for part in Path::new(rel.trim()).components() {
        match part {
            Component::CurDir => {}
            Component::Normal(name) => {
                let text = name.to_string_lossy();
                if text.contains(':') || text.ends_with('.') || text.ends_with(' ') || device_name(&text) {
                    return Err(outside());
                }
                at.push(name);
                // Whatever is already there may be a shortcut to somewhere else.
                if fs::symlink_metadata(&at).is_ok() {
                    let real = fs::canonicalize(&at).map_err(|_| outside())?;
                    if !real.starts_with(root) {
                        return Err(outside());
                    }
                    at = real;
                }
            }
            _ => return Err(outside()),
        }
    }
    Ok(at)
}

/// Like `inside`, for things that change: never the folder itself.
fn within(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let at = inside(root, rel)?;
    if at == root {
        return Err("Name a file in the folder.".into());
    }
    Ok(at)
}

pub fn list(root: &Path, rel: &str) -> Result<String, String> {
    let dir = inside(root, rel)?;
    let mut names: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| format!("Could not open that folder: {e}"))?
        .flatten()
        .map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            match e.metadata() {
                Ok(m) if m.is_dir() => format!("{name}/"),
                Ok(m) => format!("{name} ({} bytes)", m.len()),
                Err(_) => name,
            }
        })
        .collect();
    names.sort();
    if names.is_empty() {
        return Ok("(empty folder)".into());
    }
    let more = names.len().saturating_sub(200);
    names.truncate(200);
    if more > 0 {
        names.push(format!("…and {more} more"));
    }
    Ok(names.join("\n"))
}

fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}\n…(cut: the rest is not shown)", &text[..end]),
        None => text.to_string(),
    }
}

fn whole_text(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path).map_err(|_| "That file was not found.")?.len();
    if size > 2_000_000 {
        return Err("That file is too big to read.".into());
    }
    String::from_utf8(fs::read(path).map_err(|e| format!("Could not read it: {e}"))?).map_err(|_| "That is not a text file.".to_string())
}

pub fn read_text(root: &Path, rel: &str) -> Result<String, String> {
    Ok(clip(&whole_text(&within(root, rel)?)?, MAX_READ_CHARS))
}

/// A picture file as (mime type, bytes), or None when the name is not a picture's.
pub fn read_picture(root: &Path, rel: &str) -> Option<Result<(&'static str, Vec<u8>), String>> {
    let mime = match Path::new(rel).extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    };
    Some(within(root, rel).and_then(|at| match fs::metadata(&at) {
        Ok(m) if m.len() <= 8_000_000 => fs::read(&at).map(|b| (mime, b)).map_err(|e| format!("Could not read it: {e}")),
        Ok(_) => Err("That picture is too big (up to 8 MB).".into()),
        Err(_) => Err("That file was not found.".into()),
    }))
}

fn writable(root: &Path, rel: &str, content: &str) -> Result<PathBuf, String> {
    let at = within(root, rel)?;
    if at.is_dir() {
        return Err("That is a folder, not a file.".into());
    }
    if content.len() > MAX_WRITE_BYTES {
        return Err("That is too much for one file (up to 200 KB).".into());
    }
    Ok(at)
}

/// What the person is shown before a file is written: the whole new file, or the lines that change.
pub fn preview_write(root: &Path, rel: &str, content: &str) -> Result<String, String> {
    let at = writable(root, rel, content)?;
    let new: Vec<&str> = content.lines().collect();
    if !at.exists() {
        return Ok(format!("New file {rel} ({} lines):\n\n{}", new.len(), clip(content, MAX_PREVIEW_CHARS)));
    }
    let Ok(text) = whole_text(&at) else {
        return Ok(format!("Replaces {rel}, which is not a text file, with:\n\n{}", clip(content, MAX_PREVIEW_CHARS)));
    };
    let old: Vec<&str> = text.lines().collect();
    let same_start = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let room = old.len().min(new.len()) - same_start;
    let same_end = old.iter().rev().zip(new.iter().rev()).take(room).take_while(|(a, b)| a == b).count();
    let mut lines: Vec<String> = old[same_start..old.len() - same_end].iter().map(|l| format!("- {l}")).collect();
    lines.extend(new[same_start..new.len() - same_end].iter().map(|l| format!("+ {l}")));
    Ok(format!("Changes {rel}, from line {}:\n\n{}", same_start + 1, clip(&lines.join("\n"), MAX_PREVIEW_CHARS)))
}

pub fn write(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    let at = writable(root, rel, content)?;
    if let Some(parent) = at.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not make the folder: {e}"))?;
    }
    fs::write(at, content).map_err(|e| format!("Could not write it: {e}"))
}

/// Something that exists in the folder (for moving and deleting).
pub fn existing(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let at = within(root, rel)?;
    if !at.exists() {
        return Err(format!("\"{rel}\" was not found."));
    }
    Ok(at)
}

pub fn move_item(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let (from, target) = (existing(root, from)?, within(root, to)?);
    if target.exists() {
        return Err(format!("\"{to}\" is already there. Nothing was replaced."));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not make the folder: {e}"))?;
    }
    fs::rename(from, target).map_err(|e| format!("Could not move it: {e}"))
}

/// Moves a file or folder to the Recycle Bin, so that a wrong yes can be undone.
pub fn recycle(root: &Path, rel: &str) -> Result<(), String> {
    let at = existing(root, rel)?;
    #[cfg(windows)]
    {
        crate::computer::recycle(&plain(&at))
    }
    #[cfg(not(windows))]
    {
        let _ = at;
        Err("Deleting is only available on Windows for now.".into())
    }
}

/// Runs one command with the folder as its starting place. It has the person's own rights: it is asked about first.
pub fn run_command(root: &Path, command: &str, limit: Duration) -> Result<String, String> {
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // no console window
    }
    let mut child = cmd
        .current_dir(plain(root))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start it: {e}"))?;

    // Read while it runs: a full pipe would stop the program.
    let (tx, rx) = std::sync::mpsc::channel();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|p| Box::new(p) as _), child.stderr.take().map(|p| Box::new(p) as _)];
    for mut pipe in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut all = Vec::new();
            let _ = pipe.by_ref().take(1_000_000).read_to_end(&mut all);
            let _ = tx.send(all);
        });
    }
    drop(tx);

    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() >= limit {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                // The programs it started have to go too.
                let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).creation_flags(0x0800_0000).output();
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("The command was stopped after {} seconds.", limit.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let mut out = String::new();
    while let Ok(part) = rx.recv_timeout(Duration::from_secs(2)) {
        out.push_str(&String::from_utf8_lossy(&part));
    }
    let out = clip(out.trim(), MAX_OUTPUT_CHARS);
    Ok(format!("{}\n(exit code {})", if out.is_empty() { "(no output)" } else { &out }, status.code().unwrap_or(-1)))
}
