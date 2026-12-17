// Tauri's global is injected before page scripts. Only four narrow native commands are exposed.
(()=>{
 if(!window.__TAURI__?.core?.invoke)return;
 const invoke=window.__TAURI__.core.invoke;
 function payload(value){
  if(typeof value==='string')return {data:value,encoding:'utf8'};
  if(!(value instanceof Uint8Array))throw Error('Unsupported backup data');
  let text='';for(let i=0;i<value.length;i+=8192)text+=String.fromCharCode(...value.subarray(i,i+8192));
  return {data:btoa(text),encoding:'base64'};
 }
 window.NepseDesktop=Object.freeze({
  chooseBackupFolder:()=>invoke('choose_backup_folder'),
  clearBackupFolder:()=>invoke('clear_backup_folder'),
  writeAutomaticBackup:(name,value)=>invoke('write_automatic_backup',{name,...payload(value)}),
  saveBackupFile:(name,value)=>invoke('save_backup_file',{name,...payload(value)})
 });
})();
