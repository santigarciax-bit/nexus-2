//! Where API keys and sign-in tokens are kept: the system's credential vault on computers,
//! iPhones and iPads, and a file in the app's private storage on Android.

#[cfg(not(target_os = "android"))]
mod vault {
    use crate::{err, CmdResult, SERVICE};

    pub fn get(name: &str) -> Option<String> {
        keyring::Entry::new(SERVICE, name).ok()?.get_password().ok()
    }
    pub fn set(name: &str, value: &str) -> CmdResult<()> {
        keyring::Entry::new(SERVICE, name).map_err(err)?.set_password(value).map_err(err)
    }
    pub fn delete(name: &str) -> CmdResult<()> {
        match keyring::Entry::new(SERVICE, name).map_err(err)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(err(e)),
        }
    }
}
#[cfg(not(target_os = "android"))]
pub use vault::{delete, get, set};

#[cfg(any(test, target_os = "android"))]
mod file {
    use crate::{err, CmdResult};
    use std::{collections::BTreeMap, io::ErrorKind, path::PathBuf, sync::Mutex};

    /// Keys in one file that only this app can read.
    pub struct FileStore {
        path: PathBuf,
        busy: Mutex<()>,
    }

    impl FileStore {
        pub fn new(path: PathBuf) -> Self {
            FileStore { path, busy: Mutex::new(()) }
        }
        fn read(&self) -> CmdResult<BTreeMap<String, String>> {
            match std::fs::read_to_string(&self.path) {
                Ok(text) => serde_json::from_str(&text).map_err(|_| "The saved keys file is damaged".into()),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
                Err(e) => Err(err(e)),
            }
        }
        /// What a change starts from. A damaged file would stop keys being saved for good, so it is
        /// put aside (not thrown away) and a new one is started.
        fn read_for_change(&self) -> CmdResult<BTreeMap<String, String>> {
            match std::fs::read_to_string(&self.path) {
                Ok(text) if serde_json::from_str::<BTreeMap<String, String>>(&text).is_err() => {
                    std::fs::rename(&self.path, self.path.with_extension("damaged.json")).map_err(err)?;
                    Ok(BTreeMap::new())
                }
                _ => self.read(),
            }
        }
        /// Written beside the file and moved over it, so a half-written file is never left behind.
        fn write(&self, keys: &BTreeMap<String, String>) -> CmdResult<()> {
            if let Some(folder) = self.path.parent() {
                std::fs::create_dir_all(folder).map_err(err)?;
            }
            let draft = self.path.with_extension("tmp");
            std::fs::write(&draft, serde_json::to_string(keys).map_err(err)?).map_err(err)?;
            std::fs::rename(&draft, &self.path).map_err(err)
        }
        pub fn get(&self, name: &str) -> Option<String> {
            let _busy = self.busy.lock().unwrap();
            self.read().ok()?.remove(name)
        }
        pub fn set(&self, name: &str, value: &str) -> CmdResult<()> {
            let _busy = self.busy.lock().unwrap();
            let mut keys = self.read_for_change()?;
            keys.insert(name.into(), value.into());
            self.write(&keys)
        }
        pub fn delete(&self, name: &str) -> CmdResult<()> {
            let _busy = self.busy.lock().unwrap();
            let mut keys = self.read_for_change()?;
            match keys.remove(name) {
                Some(_) => self.write(&keys),
                None => Ok(()),
            }
        }
    }
}
#[cfg(any(test, target_os = "android"))]
pub use file::FileStore;

#[cfg(target_os = "android")]
mod android {
    use super::FileStore;
    use crate::CmdResult;
    use std::{path::Path, sync::OnceLock};

    static STORE: OnceLock<FileStore> = OnceLock::new();
    const NOT_READY: &str = "The app is still starting";

    /// Android treats this as an ordinary folder. What keeps it out of backups and phone-to-phone
    /// transfers is the manifest (scripts/patch-android.mjs). Renaming it would lose saved keys.
    pub fn init(data_dir: &Path) {
        let _ = STORE.set(FileStore::new(data_dir.join("no_backup").join("keys.json")));
    }
    pub fn get(name: &str) -> Option<String> {
        STORE.get()?.get(name)
    }
    pub fn set(name: &str, value: &str) -> CmdResult<()> {
        STORE.get().ok_or(NOT_READY)?.set(name, value)
    }
    pub fn delete(name: &str) -> CmdResult<()> {
        STORE.get().ok_or(NOT_READY)?.delete(name)
    }
}
#[cfg(target_os = "android")]
pub use android::{delete, get, init, set};
