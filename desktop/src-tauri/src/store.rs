use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs::{self, OpenOptions}, io::{self, Write}, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

const LIMIT: usize = 32 * 1024 * 1024;
const KEEP: usize = 45;
#[derive(Default, Serialize, Deserialize)]
struct Settings { folder: Option<PathBuf>, #[serde(default)] owned: HashMap<String, Vec<Entry>> }
#[derive(Clone, Serialize, Deserialize)]
struct Entry { name: String, hash: String }
fn digest(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }
fn valid_name(name: &str) -> bool { Regex::new(r"^nepse-sathi-auto-\d{8}T\d{9}Z-[a-f0-9]{16}\.(json|xlsx)$").unwrap().is_match(name) }
fn format_name(name: &str) -> &str { if name.ends_with(".xlsx") { "xlsx" } else { "json" } }
fn invalid(message: &str) -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, message) }

pub struct BackupStore { root: PathBuf }
impl BackupStore {
    pub fn new(root: PathBuf) -> Self { Self { root } }
    fn read(&self) -> io::Result<Settings> {
        match fs::read(self.root.join("desktop-backup-settings.json")) {
            Ok(data) => serde_json::from_slice(&data).map_err(|e| invalid(&e.to_string())),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Settings::default()), Err(e) => Err(e),
        }
    }
    fn save(&self, settings: &Settings) -> io::Result<()> {
        fs::create_dir_all(&self.root)?;
        let nonce=SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let temp=self.root.join(format!(".backup-settings-{nonce}.tmp"));
        let result=(||{let mut f=OpenOptions::new().write(true).create_new(true).open(&temp)?;f.write_all(&serde_json::to_vec(settings).map_err(|e|invalid(&e.to_string()))?)?;f.sync_all()?;fs::rename(&temp,self.root.join("desktop-backup-settings.json"))})();
        if result.is_err() { let _=fs::remove_file(temp); } result
    }
    pub fn choose(&self, folder: &Path) -> io::Result<()> {
        let folder=folder.canonicalize()?; if !folder.is_dir(){return Err(invalid("Select a folder"));}
        let mut settings=self.read()?;settings.folder=Some(folder);self.save(&settings)
    }
    pub fn clear(&self) -> io::Result<()> { let mut settings=self.read()?;settings.folder=None;self.save(&settings) }
    pub fn write(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        if !valid_name(name){return Err(invalid("Invalid backup name"));}if bytes.len()>LIMIT{return Err(invalid("Backup exceeds 32 MB"));}
        let mut settings=self.read()?;let folder=settings.folder.clone().ok_or_else(|| invalid("Choose a backup folder first"))?;
        let dest=folder.join(name);
        let mut file=OpenOptions::new().write(true).create_new(true).open(&dest)?;
        if let Err(e)=file.write_all(bytes).and_then(|_|file.sync_all()){drop(file);let _=fs::remove_file(dest);return Err(e)} drop(file);
        let key=folder.to_string_lossy().to_string();let owned=settings.owned.entry(key.clone()).or_default();owned.push(Entry{name:name.into(),hash:digest(bytes)});
        if let Err(e)=self.save(&settings){ /* Ownership could not be recorded: remove the file we just created so no unmanaged file lingers. */ let _=fs::remove_file(&dest); return Err(e); } // Record ownership before any pruning.
        let owned=settings.owned.get(&key).cloned().unwrap_or_default();
        let mut json=owned.iter().filter(|x|valid_name(&x.name)&&format_name(&x.name)=="json").count();
        let mut xlsx=owned.iter().filter(|x|valid_name(&x.name)&&format_name(&x.name)=="xlsx").count();
        let mut keep=Vec::new();
        for entry in owned {
            if !valid_name(&entry.name){keep.push(entry);continue;}
            let count=if format_name(&entry.name)=="xlsx" {&mut xlsx} else {&mut json};
            if *count<=KEEP {keep.push(entry);continue;}
            let target=folder.join(&entry.name);
            match fs::symlink_metadata(&target) {
                Err(e) if e.kind()==io::ErrorKind::NotFound => {*count-=1;},
                Ok(m) if m.is_file() && !m.file_type().is_symlink() => {
                    if m.len()>LIMIT as u64 {*count-=1;continue;}
                    match fs::read(&target) {
                        Ok(data) if digest(&data)!=entry.hash => {*count-=1;},
                        Ok(_) => {if fs::remove_file(&target).is_ok(){*count-=1}else{keep.push(entry)}},
                        Err(_) => keep.push(entry),
                    }
                }
                _ => keep.push(entry),
            }
        }
        settings.owned.insert(key,keep);self.save(&settings)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backups_preserve_manual_and_modified_files() {
        let root=tempfile::tempdir().unwrap();let folder=root.path().join("sync");fs::create_dir(&folder).unwrap();let store=BackupStore::new(root.path().join("data"));
        let name=|i:u64| format!("nepse-sathi-auto-20250101T000000000Z-{i:016x}.json");
        assert!(store.write(&name(0),b"x").is_err());store.choose(&folder).unwrap();
        fs::write(folder.join("manual.json"),b"manual").unwrap();store.write(&name(0),b"old").unwrap();fs::write(folder.join(name(0)),b"edited").unwrap();
        for i in 1..47 {store.write(&name(i),b"payload").unwrap();}
        assert_eq!(fs::read_dir(&folder).unwrap().count(),47);assert_eq!(fs::read(folder.join(name(0))).unwrap(),b"edited");assert_eq!(fs::read(folder.join("manual.json")).unwrap(),b"manual");
        assert!(store.write("../manual.json",b"bad").is_err());assert!(store.write(&name(46),b"bad").is_err());store.clear().unwrap();assert!(store.write(&name(99),b"bad").is_err());
    }
}
