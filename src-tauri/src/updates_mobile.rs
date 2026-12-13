//! Phones and tablets are updated by installing a newer app, not from inside this one.
//! These stand in for `updates.rs` there.
use super::CmdResult;
use tauri::{ipc::Channel, AppHandle};

/// Always "nothing newer".
#[tauri::command]
pub async fn update_check(_app: AppHandle) -> CmdResult<Option<()>> {
    Ok(None)
}

#[tauri::command]
pub async fn update_install(_app: AppHandle, _on_progress: Channel<u8>) -> CmdResult<()> {
    Err("Install the newer app to update.".into())
}
