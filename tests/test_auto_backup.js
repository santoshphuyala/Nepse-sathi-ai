const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {indexedDB}=require('fake-indexeddb');
const {webcrypto}=require('node:crypto');
class Storage {getItem(k){return Object.prototype.hasOwnProperty.call(this,k)?this[k]:null}setItem(k,v){this[k]=String(v)}removeItem(k){delete this[k]}}
const localStorage=new Storage();
const messages=[];
const ctx=vm.createContext({
 console,indexedDB,crypto:webcrypto,localStorage,Blob,File,TextEncoder,Uint8Array,Uint8ClampedArray,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array,DataView,ArrayBuffer,Date,Map,Set,Object,Array,Number,String,Promise,RegExp,Symbol,JSON,
 btoa,atob,document:{getElementById:()=>null},alert:x=>messages.push(x),confirm:()=>true,T:e=>e,setInterval:()=>1,setTimeout,
});
ctx.window=ctx;
vm.runInContext(fs.readFileSync('static/auto-backup.js','utf8'),ctx);
const backup=vm.runInContext('autoBackup',ctx);
function initDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('portfolio-test',1);r.onupgradeneeded=()=>{const s=r.result.createObjectStore('items');s.createIndex('name','name')};r.onsuccess=()=>{const d=r.result,tx=d.transaction('items','readwrite');tx.objectStore('items').put({name:'NABIL',qty:30},'stock');tx.oncomplete=()=>{d.close();resolve()};tx.onerror=()=>reject(tx.error)};r.onerror=()=>reject(r.error)})}
async function dbRecord(){return new Promise((resolve,reject)=>{const r=indexedDB.open('portfolio-test');r.onsuccess=()=>{const d=r.result,tx=d.transaction('items'),g=tx.objectStore('items').get('stock');g.onsuccess=()=>{d.close();resolve(g.result)};g.onerror=()=>reject(g.error)};r.onerror=()=>reject(r.error)})}
(async()=>{
 localStorage.setItem('port',JSON.stringify([{s:'NABIL',q:30,p:200}]));
 await initDb();
 const snapshot=await backup.makeSnapshot(false);
 assert.equal(snapshot.indexedDB.length,1);
 assert.equal(snapshot.indexedDB[0].stores[0].indexes[0].name,'name');
 localStorage.setItem('port','[]');
 await backup.restoreSnapshot(snapshot);
 assert.match(localStorage.getItem('port'),/NABIL/);
 assert.equal((await dbRecord()).qty,30);
 assert.equal(JSON.parse(localStorage.getItem('nepse_auto_backup_config')).enabled,false);
 localStorage.setItem('huge','x'.repeat(300000));
 const smaller=await backup.makeSnapshot(true);
 assert.equal(smaller.omitted,1);
 assert.match(backup.dateName(),/^nepse-sathi-auto-\d{8}T\d{9}Z-[a-f0-9]{16}\.json$/);
 let writes=[],workbooks=[];
 ctx.excelBackup={create:async()=>new Uint8Array([1,2,3]),toBase64:()=>'',MIME:'application/octet-stream'};
 ctx.NepseAndroid={writeAutomaticBackup:(name,text)=>{writes.push({name,text});return JSON.stringify({ok:true})},writeAutomaticWorkbook:(name)=>{workbooks.push(name);return JSON.stringify({ok:true})}};
 localStorage.removeItem('huge');
 localStorage.setItem('nepse_auto_backup_config',JSON.stringify({enabled:true,minutes:30,destination:'android'}));
 await backup.run(true);assert.equal(writes.length,1);
 await backup.run(true);assert.equal(writes.length,1,'unchanged data must not create another backup');assert.equal(workbooks.length,1);
 localStorage.setItem('port','updated');await backup.run(true);assert.equal(writes.length,2);
 localStorage.setItem('large','x'.repeat(33*1024*1024));await backup.run(true);assert.equal(writes.length,3);
 assert.equal(JSON.parse(writes[2].text).snapshot.omitted,1);
 assert.ok(Buffer.byteLength(writes[2].text)<32*1024*1024);
 localStorage.setItem('large','y'.repeat(33*1024*1024));await backup.run(true);assert.equal(writes.length,4,'changes to omitted data must change the fingerprint');
 localStorage.removeItem('large');
 const desktopWrites=[];ctx.NepseDesktop={writeAutomaticBackup:async(name,data)=>desktopWrites.push({name,data})};
 localStorage.setItem('nepse_auto_backup_config',JSON.stringify({enabled:true,minutes:30,destination:'desktop'}));
 await backup.run(true);assert.equal(desktopWrites.length,2);assert.match(desktopWrites[0].name,/\.json$/);assert.match(desktopWrites[1].name,/\.xlsx$/);
 // Inject the internal handle store to simulate the browser File System Access API.
 const state=new Map(),files=new Map();
 const handle={queryPermission:async()=> 'granted',getFileHandle:async(name,opts)=>{
  if(!files.has(name)&&!opts?.create){const e=new Error('missing');e.name='NotFoundError';throw e}
  if(!files.has(name))files.set(name,'');
  return {createWritable:async()=>({write:async text=>files.set(name,text),close:async()=>{},abort:async()=>{}}),getFile:async()=>({arrayBuffer:async()=>new TextEncoder().encode(files.get(name)).buffer})};
 },removeEntry:async name=>{if(!files.delete(name)){const e=new Error('missing');e.name='NotFoundError';throw e}}};
 state.set('folder',{id:'one',handle});
 ctx.testGet=k=>state.get(k);ctx.testPut=(k,v)=>state.set(k,v);
 let code=fs.readFileSync('static/auto-backup.js','utf8').replace("const readSetting=k=>store('readonly',s=>s.get(k)), writeSetting=(k,v)=>store('readwrite',s=>s.put(v,k));","const readSetting=async k=>testGet(k), writeSetting=async(k,v)=>testPut(k,v);");
 const c2=vm.createContext({...ctx,window:null});c2.window=c2;
 vm.runInContext(code,c2);const folderBackup=vm.runInContext('autoBackup',c2);
 for(let i=0;i<47;i++){
  const name='nepse-sathi-auto-20250101T000000000Z-'+i.toString(16).padStart(16,'0')+'.json';
  await folderBackup.folderWrite(name,JSON.stringify({i}));
  if(i===0)files.set(name,'manually edited');
 }
 files.set('manual-backup.json','keep');
 assert.equal(files.size,47); // 45 recent + modified original + manual
 assert.equal(files.get('manual-backup.json'),'keep');
 assert.equal(files.get('nepse-sathi-auto-20250101T000000000Z-0000000000000000.json'),'manually edited');
 assert.equal(messages.length,1);
 console.log('Automatic snapshot and restore tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
