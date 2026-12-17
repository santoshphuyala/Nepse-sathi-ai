'use strict';
const {app,BrowserWindow,protocol,session,ipcMain,dialog,shell}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createBackupStore}=require('./backup.cjs');
const APP_URL='app://nepse/index.html';
protocol.registerSchemesAsPrivileged([{scheme:'app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
let windowRef,store,queue=Promise.resolve();
const fromApp=event=>event.sender===windowRef?.webContents && event.senderFrame?.url===APP_URL;
app.whenReady().then(async()=>{
 store=createBackupStore(app.getPath('userData'));
 protocol.handle('app',async request=>{
  if(request.url!==APP_URL)return new Response('Not found',{status:404});
  const data=await fs.readFile(path.join(__dirname,'app','index.html'));
  const csp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src https://api.github.com https://raw.githubusercontent.com; img-src data:; frame-src 'none'; base-uri 'none'; form-action 'none'";
  return new Response(data,{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':csp}});
 });
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 session.defaultSession.setPermissionCheckHandler(()=>false);
 ipcMain.handle('backup:choose',async event=>{
  if(!fromApp(event))throw Error('Unauthorized');
  const result=await dialog.showOpenDialog(windowRef,{title:'Choose a folder for automatic backups',properties:['openDirectory','createDirectory']});
  if(result.canceled||!result.filePaths[0])return false;await store.choose(result.filePaths[0]);return true;
 });
 ipcMain.handle('backup:clear',async event=>{if(!fromApp(event))throw Error('Unauthorized');await store.clear()});
 ipcMain.handle('backup:write',async(event,name,data)=>{
  if(!fromApp(event))throw Error('Unauthorized');
  const operation=queue.then(()=>store.write(name,data));queue=operation.catch(()=>{});await operation;
 });
 function createWindow(){
  windowRef=new BrowserWindow({width:1100,height:800,minWidth:360,minHeight:540,show:false,backgroundColor:'#14285d',title:'NEPSE Sathi',icon:path.join(__dirname,'resources','icon.ico'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
  windowRef.once('ready-to-show',()=>windowRef.show());windowRef.setMenuBarVisibility(false);
  windowRef.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  windowRef.webContents.on('will-navigate',(event,url)=>{if(url!==APP_URL){event.preventDefault();try{if(new URL(url).protocol==='https:')shell.openExternal(url)}catch{}}});
  windowRef.loadURL(APP_URL);
 }
 createWindow();app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)createWindow()});
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit()});
