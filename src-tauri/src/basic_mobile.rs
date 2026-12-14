//! Basic mode drives the Nexus website in a second, hidden window, which phones and tablets do
//! not offer. These stand in for `basic.rs` there.
use super::CmdResult;
use tauri::AppHandle;

pub const LABEL: &str = "relay";
const NOT_HERE: &str = "Basic mode is only on computers. Add an API key in Settings.";

#[derive(Default)]
pub struct Relay;

#[tauri::command]
pub async fn basic_status(_app: AppHandle) -> CmdResult<bool> {
    Ok(false)
}

#[tauri::command]
pub async fn basic_sign_in(_app: AppHandle) -> CmdResult<()> {
    Err(NOT_HERE.into())
}

pub async fn ask(_app: &AppHandle, _conversation: i64, _fresh_prefix: &str, _question: &str) -> CmdResult<String> {
    Err(NOT_HERE.into())
}
