#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod store;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use store::BackupStore;
struct BackupLock(std::sync::Arc<Mutex<()>>);
fn root(app: &AppHandle) -> Result<BackupStore, String> { Ok(BackupStore::new(app.path().app_data_dir().map_err(|e|e.to_string())?)) }
fn decode(data: &str, encoding: &str) -> Result<Vec<u8>, String> {
    if data.len()>45_000_000 {return Err("Backup exceeds 32 MB".into());}
    let bytes=match encoding {"utf8"=>data.as_bytes().to_vec(),"base64"=>STANDARD.decode(data).map_err(|e|e.to_string())?,_=>return Err("Unsupported backup encoding".into())};
    if bytes.len()>32*1024*1024 {return Err("Backup exceeds 32 MB".into());} Ok(bytes)
}
// File and dialog work is blocking; run it on Tauri's blocking thread pool
// (tauri::async_runtime::spawn_blocking) instead of holding a std::sync::Mutex
// guard across an await point on the async executor.
#[tauri::command]
async fn choose_backup_folder(app: AppHandle, lock: State<'_, BackupLock>) -> Result<bool,String> {
    let lock = lock.inner().0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let chosen=app.dialog().file().set_title("Choose a folder for automatic backups").blocking_pick_folder();
        if let Some(folder)=chosen {let folder=folder.into_path().map_err(|e|e.to_string())?;let _guard=lock.lock().map_err(|e|e.to_string())?;root(&app)?.choose(&folder).map_err(|e|e.to_string())?;return Ok::<bool,String>(true)} Ok(false)
    }).await.map_err(|e|e.to_string())?  
}
#[tauri::command]
async fn clear_backup_folder(app: AppHandle, lock: State<'_, BackupLock>) -> Result<(),String> {
    let lock = lock.inner().0.clone();
    tauri::async_runtime::spawn_blocking(move || {let _guard=lock.lock().map_err(|e|e.to_string())?;root(&app)?.clear().map_err(|e|e.to_string())})
        .await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn write_automatic_backup(app: AppHandle, lock: State<'_, BackupLock>, name: String, data: String, encoding: String) -> Result<(),String> {
    let bytes=decode(&data,&encoding)?;let lock = lock.inner().0.clone();
    tauri::async_runtime::spawn_blocking(move || {let _guard=lock.lock().map_err(|e|e.to_string())?;root(&app)?.write(&name,&bytes).map_err(|e|e.to_string())})
        .await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn save_backup_file(app: AppHandle, name: String, data: String, encoding: String) -> Result<bool,String> {
    let allowed=regex::Regex::new(r"^nepse-sathi-(auto|backup)-[A-Za-z0-9TZ-]+\.(json|xlsx)$").unwrap();
    if !allowed.is_match(&name){return Err("Invalid backup name".into())}let bytes=decode(&data,&encoding)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(file)=app.dialog().file().set_title("Save backup").set_file_name(&name).blocking_save_file() {
            let path=file.into_path().map_err(|e|e.to_string())?;std::fs::write(path,bytes).map_err(|e|e.to_string())?;return Ok::<bool,String>(true)
        } Ok(false)
    }).await.map_err(|e|e.to_string())?
}
fn main(){
    tauri::Builder::default().plugin(tauri_plugin_dialog::init()).manage(BackupLock(std::sync::Arc::new(Mutex::new(()))))
        .invoke_handler(tauri::generate_handler![choose_backup_folder,clear_backup_folder,write_automatic_backup,save_backup_file])
        .run(tauri::generate_context!()).expect("could not start NEPSE Sathi");
}
