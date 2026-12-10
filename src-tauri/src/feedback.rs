//! The Feedback button: opens the person's own mail app with a ready-to-send message.
use super::{connectors, CmdResult};

/// Where feedback goes.
const TO: &str = "santi.garciax@icloud.com";

/// Opens the fixed remote test machine link (it forwards to whichever machine is running now).
#[tauri::command]
pub fn open_test_machines() -> CmdResult<()> {
    connectors::open_browser("https://santigarciax-bit.github.io/nexus-2/remote.html")
}

#[tauri::command]
pub fn feedback_address() -> String {
    TO.into()
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            10 => "%0D%0A".into(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[tauri::command]
pub fn feedback_send(subject: String, body: String) -> CmdResult<()> {
    let subject: String = subject.chars().filter(|c| !c.is_control()).take(120).collect();
    // Windows refuses very long mail links.
    let body: String = body.chars().take(1500).collect();
    connectors::open_browser(&format!("mailto:{TO}?subject={}&body={}", encode(&subject), encode(&body)))
}
