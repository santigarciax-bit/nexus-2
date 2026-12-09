//! Self-update: asks GitHub for the latest published release, verifies its signature and installs it.
//! Installs that need no password are updated by themselves when the app starts.
use super::{err, CmdResult};
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    /// Should install by itself: needs nothing from the user and hasn't been attempted already.
    silent: bool,
}

/// Holds the version whose installer was last started, so a failing installer can't loop.
/// A file, because the installer ends the app at once and web storage may not be saved yet.
fn tried_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("update-tried"))
}

/// Machine-wide installs (the MSI, or Linux packages) need an administrator's approval.
fn can_update_silently() -> bool {
    if cfg!(windows) {
        let Ok(exe) = std::env::current_exe() else { return false };
        !["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(std::env::var_os).any(|dir| exe.starts_with(dir))
    } else if cfg!(target_os = "linux") {
        std::env::var_os("APPIMAGE").is_some()
    } else {
        true
    }
}

/// Hides the Windows installer completely when it can run without elevation.
pub fn choose_install_mode(config: &mut tauri::Config) {
    if can_update_silently() {
        if let Some(updater) = config.plugins.0.get_mut("updater") {
            updater["windows"]["installMode"] = "quiet".into();
        }
    }
}

/// `None` when this is already the newest version.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> CmdResult<Option<UpdateInfo>> {
    let found = app.updater().map_err(err)?.check().await.map_err(err)?;
    Ok(found.map(|u| {
        let tried = tried_file(&app).and_then(|f| std::fs::read_to_string(f).ok()).is_some_and(|v| v == u.version);
        UpdateInfo { silent: can_update_silently() && !tried, version: u.version }
    }))
}

/// Downloads and installs the new version, then restarts the app.
/// `on_progress` receives the downloaded percentage for the update screen.
#[tauri::command]
pub async fn update_install(app: AppHandle, on_progress: Channel<u8>) -> CmdResult<()> {
    let update = app.updater().map_err(err)?.check().await.map_err(err)?.ok_or("You already have the latest version")?;
    let mut received = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    let _ = on_progress.send((received * 100 / total).min(100) as u8);
                }
            },
            || {},
        )
        .await
        .map_err(err)?;
    let _ = on_progress.send(100);
    // Downloads are small; leave the finished bar on screen long enough to be read.
    let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(std::time::Duration::from_millis(1200))).await;
    if let Some(file) = tried_file(&app) {
        let _ = std::fs::write(file, &update.version);
    }
    update.install(bytes).map_err(err)?;
    app.restart();
}
