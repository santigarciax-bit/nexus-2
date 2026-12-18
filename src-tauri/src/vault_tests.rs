use super::vault::*;
use rusqlite::Connection;
use std::path::PathBuf;

const ADA: &str = "0123456789abcdef";
const BOB: &str = "fedcba9876543210";
const KEY: [u8; 32] = [7; 32];

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let mut n = [0u8; 8];
        getrandom::getrandom(&mut n).unwrap();
        let path = std::env::temp_dir().join(format!("nexus-vault-test-{}", u64::from_le_bytes(n)));
        std::fs::create_dir_all(&path).unwrap();
        Folder(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn add(db: &Connection, text: &str) {
    db.execute_batch("CREATE TABLE IF NOT EXISTS t(v TEXT)").unwrap();
    db.execute("INSERT INTO t(v) VALUES(?1)", [text]).unwrap();
}
fn rows(db: &Connection) -> Vec<String> {
    let Ok(mut q) = db.prepare("SELECT v FROM t ORDER BY rowid") else { return Vec::new() };
    let found = q.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
    found
}
fn contains(bytes: &[u8], text: &str) -> bool {
    bytes.windows(text.len()).any(|w| w == text.as_bytes())
}

#[test]
fn an_account_is_saved_encrypted_and_opens_again() {
    let f = Folder::new();
    let (mut open, db) = open(&f.0, ADA, &KEY, false).unwrap();
    add(&db, "secret mission");
    save(&mut open, &db).unwrap();
    let file = std::fs::read(f.0.join("accounts").join(format!("{ADA}.db.enc"))).unwrap();
    assert!(!contains(&file, "secret mission"));
    assert!(!contains(&file, "SQLite format"));
    drop((open, db));

    let (_open, db) = super::vault::open(&f.0, ADA, &KEY, false).unwrap();
    assert_eq!(rows(&db), ["secret mission"]);
}

#[test]
fn another_key_or_another_accounts_file_is_refused_and_left_alone() {
    let f = Folder::new();
    let (mut first, db) = open(&f.0, ADA, &KEY, false).unwrap();
    add(&db, "mine");
    save(&mut first, &db).unwrap();
    drop((first, db));
    let path = f.0.join("accounts").join(format!("{ADA}.db.enc"));
    let before = std::fs::read(&path).unwrap();

    assert!(open(&f.0, ADA, &[8; 32], false).is_err());
    std::fs::copy(&path, f.0.join("accounts").join(format!("{BOB}.db.enc"))).unwrap();
    assert!(open(&f.0, BOB, &KEY, false).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), before);
}

#[test]
fn the_first_account_takes_over_old_data_and_the_plain_file_goes_on_the_next_open() {
    let f = Folder::new();
    add(&Connection::open(f.0.join("nexus.db")).unwrap(), "from before");

    let (mut first, db) = open(&f.0, ADA, &KEY, true).unwrap();
    assert_eq!(rows(&db), ["from before"]);
    save(&mut first, &db).unwrap();
    assert!(f.0.join("nexus.db").exists(), "kept until the encrypted copy has been opened once");
    drop((first, db));

    let (_first, db) = open(&f.0, ADA, &KEY, true).unwrap();
    assert_eq!(rows(&db), ["from before"]);
    assert!(!f.0.join("nexus.db").exists());
}

#[test]
fn a_later_account_does_not_see_or_touch_old_data() {
    let f = Folder::new();
    add(&Connection::open(f.0.join("nexus.db")).unwrap(), "not yours");
    let (mut second, db) = open(&f.0, BOB, &KEY, false).unwrap();
    assert!(rows(&db).is_empty());
    add(&db, "new");
    save(&mut second, &db).unwrap();
    drop((second, db));
    let _again = open(&f.0, BOB, &KEY, false).unwrap();
    assert!(f.0.join("nexus.db").exists());
}

#[test]
fn saves_only_when_something_changed() {
    let f = Folder::new();
    let (mut ada, db) = open(&f.0, ADA, &KEY, false).unwrap();
    add(&db, "one");
    save(&mut ada, &db).unwrap();
    assert!(!save_if_changed(&mut ada, &db).unwrap());
    add(&db, "two");
    assert!(save_if_changed(&mut ada, &db).unwrap());
    drop((ada, db));
    let (_ada, db) = open(&f.0, ADA, &KEY, false).unwrap();
    assert_eq!(rows(&db), ["one", "two"]);
    add(&db, "three"); // a reopened database can still grow
}

#[test]
fn one_window_at_a_time() {
    let f = Folder::new();
    let held = open(&f.0, ADA, &KEY, false).unwrap();
    assert!(open(&f.0, ADA, &KEY, false).is_err());
    drop(held);
    assert!(open(&f.0, ADA, &KEY, false).is_ok());
}

#[test]
fn refuses_names_that_are_not_account_ids_and_short_keys() {
    let f = Folder::new();
    for id in ["", "../../x", "0123456789ABCDEF", "0123456789abcde", "nexus"] {
        assert!(open(&f.0, id, &KEY, false).is_err(), "{id}");
    }
    assert!(open(&f.0, ADA, &KEY[..16], false).is_err());
}

#[test]
fn the_account_list_is_kept_in_the_data_folder() {
    let f = Folder::new();
    assert_eq!(read_accounts(&f.0).unwrap(), "");
    write_accounts(&f.0, "[1]").unwrap();
    write_accounts(&f.0, "[1,2]").unwrap();
    assert_eq!(read_accounts(&f.0).unwrap(), "[1,2]");
}

#[test]
fn keys_of_later_accounts_are_kept_apart() {
    assert_eq!(crate::secrets::scoped("", "openrouter"), "openrouter");
    assert_eq!(crate::secrets::scoped("account-fedc/", "openrouter"), "account-fedc/openrouter");
}

#[test]
fn android_keys_are_sealed_to_the_account() {
    use crate::secrets::FileStore;
    let f = Folder::new();
    FileStore::for_account(&f.0, ADA, KEY, false).unwrap().set("openrouter", "sk-test-123").unwrap();
    let file = std::fs::read(f.0.join(format!("keys-{ADA}.enc"))).unwrap();
    assert!(!contains(&file, "sk-test-123") && !contains(&file, "openrouter"));
    let again = FileStore::for_account(&f.0, ADA, KEY, false).unwrap();
    assert_eq!(again.get("openrouter").as_deref(), Some("sk-test-123"));
    assert_eq!(FileStore::for_account(&f.0, ADA, [8; 32], false).unwrap().get("openrouter"), None);
}

#[test]
fn the_first_account_takes_over_android_keys_and_the_plain_file_goes_on_the_next_open() {
    use crate::secrets::FileStore;
    let f = Folder::new();
    FileStore::new(f.0.join("keys.json")).set("openrouter", "old-key").unwrap();
    let first = FileStore::for_account(&f.0, ADA, KEY, true).unwrap();
    assert_eq!(first.get("openrouter").as_deref(), Some("old-key"));
    assert!(f.0.join("keys.json").exists(), "kept until the sealed copy has been opened once");
    let again = FileStore::for_account(&f.0, ADA, KEY, true).unwrap();
    assert_eq!(again.get("openrouter").as_deref(), Some("old-key"));
    assert!(!f.0.join("keys.json").exists());
}

#[test]
fn a_later_account_does_not_get_android_keys() {
    use crate::secrets::FileStore;
    let f = Folder::new();
    FileStore::new(f.0.join("keys.json")).set("openrouter", "not yours").unwrap();
    assert_eq!(FileStore::for_account(&f.0, BOB, KEY, false).unwrap().get("openrouter"), None);
    FileStore::for_account(&f.0, BOB, KEY, false).unwrap();
    assert!(f.0.join("keys.json").exists());
}
