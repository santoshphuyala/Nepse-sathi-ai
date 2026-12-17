const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const calls=[];const window={__TAURI__:{core:{invoke:async(name,payload)=>{calls.push({name,payload});return true}}}};
const context=vm.createContext({window,Uint8Array,String,Object,Error,btoa});
vm.runInContext(fs.readFileSync('desktop/tauri-bridge.js','utf8'),context);
(async()=>{
 const api=window.NepseDesktop;assert.ok(api);
 await api.chooseBackupFolder();await api.writeAutomaticBackup('a.json','hello');await api.writeAutomaticBackup('b.xlsx',new Uint8Array([0,1,255]));await api.saveBackupFile('c.xlsx',new Uint8Array([1,2]));await api.clearBackupFolder();
 assert.deepEqual(calls.map(x=>x.name),['choose_backup_folder','write_automatic_backup','write_automatic_backup','save_backup_file','clear_backup_folder']);
 assert.equal(calls[1].payload.encoding,'utf8');assert.equal(calls[2].payload.encoding,'base64');assert.equal(calls[2].payload.data,'AAH/');
 console.log('Tauri desktop bridge tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
