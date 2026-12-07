//! Self-update: asks GitHub for the latest published release, verifies its signature and installs it.
use super::{err, CmdResult};
use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
}

/// `None` when this is already the newest version.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> CmdResult<Option<UpdateInfo>> {
    let found = app.updater().map_err(err)?.check().await.map_err(err)?;
    Ok(found.map(|u| UpdateInfo { version: u.version }))
}

/// Downloads and installs the new version, then restarts the app.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> CmdResult<()> {
    let update = app.updater().map_err(err)?.check().await.map_err(err)?.ok_or("You already have the latest version")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(err)?;
    app.restart();
}
