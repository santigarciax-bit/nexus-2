//! One encrypted database per account. It is worked on in memory and written out sealed, so the
//! data is never on disk in the clear. The key comes from the sign-in screen and is not saved here.
use crate::{err, CmdResult};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use rusqlite::{serialize::OwnedData, Connection, DatabaseName};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    ptr::NonNull,
};

const MAGIC: &[u8] = b"NXDB1";
/// The database the app used before there were accounts, with the files SQLite keeps beside it.
const PLAIN: [&str; 4] = ["nexus.db", "nexus.db-journal", "nexus.db-wal", "nexus.db-shm"];

/// The account that is signed in.
pub struct Open {
    id: String,
    key: [u8; 32],
    first: bool,
    path: PathBuf,
    /// SQLite's running change count at the last save.
    saved: i64,
    /// Held while the account is open: two windows saving whole files would undo each other.
    _lock: fs::File,
}

impl Open {
    pub fn is(&self, id: &str, key: &[u8]) -> bool {
        self.id == id && self.key == key
    }
    pub fn first(&self) -> bool {
        self.first
    }
    pub fn id(&self) -> &str {
        &self.id
    }
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Opens an account's database, starting one if there is none. The first account starts from the
/// data saved before there were accounts.
pub fn open(dir: &Path, id: &str, key: &[u8], first: bool) -> CmdResult<(Open, Connection)> {
    if !valid_id(id) {
        return Err("That is not an account".into());
    }
    let key: [u8; 32] = key.try_into().map_err(|_| "The account key is damaged")?;
    let folder = dir.join("accounts");
    fs::create_dir_all(&folder).map_err(err)?;
    let lock = fs::File::create(folder.join(format!("{id}.lock"))).map_err(err)?;
    // Only a lock someone else holds counts: a system without file locks runs one window anyway.
    if matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock)) {
        return Err("This account is already open in another N.E.X.U.S. window".into());
    }

    let path = folder.join(format!("{id}.db.enc"));
    let db = match fs::read(&path) {
        Ok(file) => {
            let db = load(&unseal(&key, id, &file)?)?;
            // The encrypted copy has now opened after a restart, so the plain original can go.
            if first && sound(&db) {
                for name in PLAIN {
                    let _ = fs::remove_file(dir.join(name));
                }
            }
            db
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let old = dir.join(PLAIN[0]);
            if first && fs::metadata(&old).is_ok_and(|m| m.len() > 0) {
                let from = Connection::open(&old).map_err(err)?;
                let data = from.serialize(DatabaseName::Main).map_err(err)?;
                load(&data)?
            } else {
                Connection::open_in_memory().map_err(err)?
            }
        }
        Err(e) => return Err(err(e)),
    };
    Ok((Open { id: id.into(), key, first, path, saved: -1, _lock: lock }, db))
}

pub fn save(open: &mut Open, db: &Connection) -> CmdResult<()> {
    let count = changes(db)?;
    let data = db.serialize(DatabaseName::Main).map_err(err)?.to_vec();
    replace(&open.path, &seal(&open.key, &open.id, data)?)?;
    open.saved = count;
    Ok(())
}

/// Saves when rows changed since the last save; says whether it did.
pub fn save_if_changed(open: &mut Open, db: &Connection) -> CmdResult<bool> {
    if changes(db)? == open.saved {
        return Ok(false);
    }
    save(open, db).map(|()| true)
}

/// The accounts themselves (names and locked keys). Kept with the data, not in the web view,
/// so that clearing the web view cannot strand an encrypted database.
pub fn read_accounts(dir: &Path) -> CmdResult<String> {
    match fs::read_to_string(dir.join("accounts.json")) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(err(e)),
    }
}

pub fn write_accounts(dir: &Path, text: &str) -> CmdResult<()> {
    fs::create_dir_all(dir).map_err(err)?;
    replace(&dir.join("accounts.json"), text.as_bytes())
}

/// Written beside the file and moved over it, so a half-written file is never left behind.
fn replace(path: &Path, bytes: &[u8]) -> CmdResult<()> {
    let draft = path.with_extension("tmp");
    let mut file = fs::File::create(&draft).map_err(err)?;
    file.write_all(bytes).and_then(|()| file.sync_all()).map_err(err)?;
    drop(file);
    fs::rename(&draft, path).map_err(err)
}

fn changes(db: &Connection) -> CmdResult<i64> {
    db.query_row("SELECT total_changes()", [], |r| r.get(0)).map_err(err)
}

fn sound(db: &Connection) -> bool {
    db.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0)).is_ok_and(|r| r == "ok")
}

/// An in-memory database holding `bytes`.
fn load(bytes: &[u8]) -> CmdResult<Connection> {
    let mut db = Connection::open_in_memory().map_err(err)?;
    // SAFETY: the buffer comes from sqlite3_malloc64, is filled completely, and SQLite frees it.
    let data = unsafe {
        let ptr = NonNull::new(rusqlite::ffi::sqlite3_malloc64(bytes.len() as u64).cast::<u8>())
            .ok_or("Not enough memory to open your data")?;
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr.as_ptr(), bytes.len());
        OwnedData::from_raw_nonnull(ptr, bytes.len())
    };
    db.deserialize(DatabaseName::Main, data, false).map_err(err)?;
    Ok(db)
}

fn cipher(key: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).expect("the key is 32 bytes"))
}

/// The account's id is part of the check, so one account's file cannot stand in for another's.
pub(crate) fn seal(key: &[u8; 32], id: &str, mut data: Vec<u8>) -> CmdResult<Vec<u8>> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::getrandom(&mut nonce).map_err(err)?;
    cipher(key)
        .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(id.as_bytes()), &mut data)
        .map_err(|_| "Your data could not be encrypted")?;
    Ok([MAGIC, &nonce, &data].concat())
}

pub(crate) fn unseal(key: &[u8; 32], id: &str, file: &[u8]) -> CmdResult<Vec<u8>> {
    const DAMAGED: &str = "This account's data file could not be opened. It has been left as it is.";
    let rest = file.strip_prefix(MAGIC).filter(|r| r.len() > NONCE_LEN).ok_or(DAMAGED)?;
    let (nonce, sealed) = rest.split_at(NONCE_LEN);
    let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| DAMAGED)?;
    let mut data = sealed.to_vec();
    let length = cipher(key).open_in_place(nonce, Aad::from(id.as_bytes()), &mut data).map_err(|_| DAMAGED)?.len();
    data.truncate(length);
    Ok(data)
}
