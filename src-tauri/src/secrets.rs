//! Where API keys and sign-in tokens are kept: the system's credential vault on computers,
//! iPhones and iPads, and on Android a file in the app's private storage, encrypted per account.

/// The name a credential is stored under for whoever is signed in.
pub fn scoped(scope: &str, name: &str) -> String {
    format!("{scope}{name}")
}

static SCOPE: std::sync::RwLock<String> = std::sync::RwLock::new(String::new());

/// Set at sign-in: every account after the first has its own keys and tokens.
pub fn set_scope(scope: String) {
    *SCOPE.write().unwrap() = scope;
}

fn current(name: &str) -> String {
    scoped(&SCOPE.read().unwrap(), name)
}

#[cfg(not(target_os = "android"))]
use vault as store;
#[cfg(target_os = "android")]
use android as store;

/// Called at sign-in. Only Android keeps the keys itself, so only there is there anything to unlock.
pub fn open_account(id: &str, key: &[u8], first: bool) -> crate::CmdResult<()> {
    #[cfg(target_os = "android")]
    android::open_account(id, key, first)?;
    #[cfg(not(target_os = "android"))]
    let _ = (id, key, first);
    Ok(())
}

pub fn get(name: &str) -> Option<String> {
    store::get(&current(name))
}
pub fn set(name: &str, value: &str) -> crate::CmdResult<()> {
    store::set(&current(name), value)
}
pub fn delete(name: &str) -> crate::CmdResult<()> {
    store::delete(&current(name))
}

/// Removes a deleted account's key from the system vault. Android keeps keys in a file instead, and
/// has no admin to delete accounts with.
pub fn forget(scope: &str, name: &str) -> crate::CmdResult<()> {
    #[cfg(not(target_os = "android"))]
    vault::delete(&scoped(scope, name))?;
    #[cfg(target_os = "android")]
    let _ = (scope, name);
    Ok(())
}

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

#[cfg(any(test, target_os = "android"))]
mod file {
    use crate::{err, CmdResult};
    use std::{collections::BTreeMap, io::ErrorKind, path::PathBuf, sync::Mutex};

    /// Keys in one file that only this app can read.
    pub struct FileStore {
        path: PathBuf,
        busy: Mutex<()>,
        /// The account's key and id, when the file is sealed to an account.
        seal: Option<([u8; 32], String)>,
    }

    impl FileStore {
        pub fn new(path: PathBuf) -> Self {
            FileStore { path, busy: Mutex::new(()), seal: None }
        }
        /// One account's keys, encrypted. The first account starts from the plain file the app used
        /// before there were accounts, which goes once the encrypted one has been opened again.
        pub fn for_account(folder: &std::path::Path, id: &str, key: [u8; 32], first: bool) -> CmdResult<Self> {
            let plain = folder.join("keys.json");
            let store = FileStore { seal: Some((key, id.into())), ..FileStore::new(folder.join(format!("keys-{id}.enc"))) };
            if store.path.exists() {
                // A keys file that will not open must not cost the old one, or lock the account out.
                if first && store.read().is_ok() {
                    let _ = std::fs::remove_file(&plain);
                }
            } else if first && plain.exists() {
                if let Ok(keys) = FileStore::new(plain).read() {
                    store.write(&keys)?;
                }
            }
            Ok(store)
        }
        /// The file's text, unsealed; None when there is no file yet.
        fn text(&self) -> CmdResult<Option<Vec<u8>>> {
            match std::fs::read(&self.path) {
                Ok(bytes) => match &self.seal {
                    Some((key, id)) => crate::vault::unseal(key, id, &bytes).map(Some),
                    None => Ok(Some(bytes)),
                },
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                Err(e) => Err(err(e)),
            }
        }
        fn read(&self) -> CmdResult<BTreeMap<String, String>> {
            match self.text()? {
                Some(text) => serde_json::from_slice(&text).map_err(|_| "The saved keys file is damaged".into()),
                None => Ok(BTreeMap::new()),
            }
        }
        /// What a change starts from. A damaged file would stop keys being saved for good, so it is
        /// put aside (not thrown away) and a new one is started.
        fn read_for_change(&self) -> CmdResult<BTreeMap<String, String>> {
            match self.read() {
                Err(_) if self.path.is_file() => {
                    std::fs::rename(&self.path, self.path.with_extension("damaged.json")).map_err(err)?;
                    Ok(BTreeMap::new())
                }
                other => other,
            }
        }
        /// Written beside the file and moved over it, so a half-written file is never left behind.
        fn write(&self, keys: &BTreeMap<String, String>) -> CmdResult<()> {
            if let Some(folder) = self.path.parent() {
                std::fs::create_dir_all(folder).map_err(err)?;
            }
            let text = serde_json::to_vec(keys).map_err(err)?;
            let bytes = match &self.seal {
                Some((key, id)) => crate::vault::seal(key, id, text)?,
                None => text,
            };
            let draft = self.path.with_extension("tmp");
            std::fs::write(&draft, bytes).map_err(err)?;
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

// Also built for tests, so that it is type-checked on computers without the Android tools.
#[cfg(any(test, target_os = "android"))]
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
mod android {
    use super::FileStore;
    use crate::CmdResult;
    use std::{
        path::{Path, PathBuf},
        sync::{OnceLock, RwLock},
    };

    static FOLDER: OnceLock<PathBuf> = OnceLock::new();
    /// Empty until someone signs in.
    static STORE: RwLock<Option<FileStore>> = RwLock::new(None);
    const NOT_READY: &str = "Sign in first";

    /// Android treats this as an ordinary folder. What keeps it out of backups and phone-to-phone
    /// transfers is the manifest (scripts/patch-android.mjs). Renaming it would lose saved keys.
    pub fn init(data_dir: &Path) {
        let _ = FOLDER.set(data_dir.join("no_backup"));
    }
    pub fn open_account(id: &str, key: &[u8], first: bool) -> CmdResult<()> {
        let folder = FOLDER.get().ok_or("The app is still starting")?;
        let key = key.try_into().map_err(|_| "The account key is damaged")?;
        *STORE.write().unwrap() = Some(FileStore::for_account(folder, id, key, first)?);
        Ok(())
    }
    pub fn get(name: &str) -> Option<String> {
        STORE.read().unwrap().as_ref()?.get(name)
    }
    pub fn set(name: &str, value: &str) -> CmdResult<()> {
        STORE.read().unwrap().as_ref().ok_or(NOT_READY)?.set(name, value)
    }
    pub fn delete(name: &str) -> CmdResult<()> {
        STORE.read().unwrap().as_ref().ok_or(NOT_READY)?.delete(name)
    }
}
#[cfg(target_os = "android")]
pub use android::init;
