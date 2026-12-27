/* Optional, in-app automatic backups. No cloud credentials are used. */
const autoBackup=(()=>{
 const CONFIG='nepse_auto_backup_config', META='nepse_auto_backup_meta', DB='nepse-auto-backup-internal';
 const INTERVALS={30:1800000,60:3600000,360:21600000,1440:86400000};
 const LIMIT=32*1024*1024, KEEP=45, PREFIX='nepse-sathi-auto-';
 let busy=false, message='', timer=null;
 const tr=(en,np)=>typeof T==='function'?T(en,np):en;
 const config=()=>{try{const x=JSON.parse(localStorage.getItem(CONFIG)||'{}');return {enabled:x.enabled===true,minutes:INTERVALS[x.minutes]?x.minutes:60,destination:['download','folder','android','desktop'].includes(x.destination)?x.destination:'download'}}catch{return {enabled:false,minutes:60,destination:'download'}}};
 const meta=()=>{try{return JSON.parse(localStorage.getItem(META)||'{}')}catch{return {}}};
 const saveMeta=x=>localStorage.setItem(META,JSON.stringify(x));
 const setStatus=x=>{message=x;const el=document.getElementById('auto-status');if(el)el.textContent=x};
 function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('settings');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 async function store(mode,fn){const d=await db();return new Promise((resolve,reject)=>{const tx=d.transaction('settings',mode),s=tx.objectStore('settings');let result;try{result=fn(s)}catch(e){d.close();reject(e);return}tx.oncomplete=()=>{d.close();resolve(result?.result)};tx.onerror=()=>{d.close();reject(tx.error)};tx.onabort=()=>{d.close();reject(tx.error)}})}
 const readSetting=k=>store('readonly',s=>s.get(k)), writeSetting=(k,v)=>store('readwrite',s=>s.put(v,k));
 const dateName=()=>PREFIX+new Date().toISOString().replace(/[-:.]/g,'')+'-'+Array.from(crypto.getRandomValues(new Uint8Array(8)),x=>x.toString(16).padStart(2,'0')).join('')+'.json';
 // Reference-aware representation preserves structured-clone values and cycles.
 async function encoder(omitHeavy){
  const seen=new Map(),nodes=[];let omitted=0;
  const binary=bytes=>{let result='';for(let i=0;i<bytes.length;i+=8192)result+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(result)};
  async function enc(v){
   if(typeof v==='string'){if(omitHeavy&&v.length>262144){omitted++;return {$omitted:'large string',length:v.length,sha256:await fingerprint(v)}}return v}
   if(v===null||typeof v==='boolean')return v;
   if(typeof v==='number')return Number.isFinite(v)?v:{$number:String(v)};
   if(typeof v==='bigint')return {$bigint:String(v)};
   if(typeof v==='undefined')return {$undefined:true};
   if(typeof v!=='object')throw Error('Unsupported value in backup');
   if(seen.has(v))return {$ref:seen.get(v)};
   const id=nodes.length;seen.set(v,id);nodes.push(null);let n;
   if(v instanceof Blob){if(!omitHeavy&&v.size>LIMIT*0.70){const e=Error('heavy');e.code='BACKUP_TOO_LARGE';throw e}if(omitHeavy){omitted++;n={type:'omitted-blob',mime:v.type,size:v.size,sha256:await hashBytes(await v.arrayBuffer())}}else n={type:typeof File!=='undefined'&&v instanceof File?'file':'blob',mime:v.type,name:v.name,lastModified:v.lastModified,data:binary(new Uint8Array(await v.arrayBuffer()))}}
   else if(v instanceof Date)n={type:'date',value:v.toISOString()};
   else if(v instanceof RegExp)n={type:'regexp',source:v.source,flags:v.flags};
   else if(v instanceof ArrayBuffer||ArrayBuffer.isView(v)){const bytes=v instanceof ArrayBuffer?new Uint8Array(v):new Uint8Array(v.buffer,v.byteOffset,v.byteLength);if(!omitHeavy&&bytes.length>LIMIT*0.70){const e=Error('heavy');e.code='BACKUP_TOO_LARGE';throw e}if(omitHeavy&&bytes.length>262144){omitted++;n={type:'omitted-binary',size:bytes.length,sha256:await hashBytes(bytes)}}else n={type:'binary',kind:v.constructor.name,data:binary(bytes)}}
   else if(Array.isArray(v))n={type:'array',items:await Promise.all(v.map(enc))};
   else if(v instanceof Map){const entries=[];for(const [k,x] of v)entries.push([await enc(k),await enc(x)]);n={type:'map',entries}}
   else if(v instanceof Set){const values=[];for(const x of v)values.push(await enc(x));n={type:'set',values}}
   else if(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null){const entries=[];for(const k of Object.keys(v).sort())entries.push([k,await enc(v[k])]);n={type:'object',entries}}
   else throw Error('Unsupported IndexedDB value: '+(v.constructor?.name||'unknown'));
   nodes[id]=n;return {$ref:id};
  }
  return {enc,nodes,omitted:()=>omitted};
 }
 async function dumpDatabases(enc){
  if(typeof indexedDB.databases!=='function')throw Error(tr('This browser cannot enumerate IndexedDB; backup cancelled rather than omit data.','यो ब्राउजरले IndexedDB सूची बनाउन सक्दैन; ब्याकअप रोकियो।'));
  const databases=(await indexedDB.databases()).filter(x=>x.name&&x.name!==DB).sort((a,b)=>a.name.localeCompare(b.name));
  const out=[];
  for(const item of databases){
   const database=await new Promise((resolve,reject)=>{const r=indexedDB.open(item.name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onupgradeneeded=()=>{r.transaction.abort()}});
   try{
    const stores=[];
    for(const name of Array.from(database.objectStoreNames).sort()){
     const result=await new Promise((resolve,reject)=>{const tx=database.transaction(name,'readonly'),s=tx.objectStore(name),rows=[],indexes=Array.from(s.indexNames).map(n=>{const i=s.index(n);return {name:n,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry}});const r=s.openCursor();r.onsuccess=()=>{const c=r.result;if(c){rows.push([c.key,c.value]);c.continue()}};tx.oncomplete=()=>resolve({name,keyPath:s.keyPath,autoIncrement:s.autoIncrement,indexes,rows});tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('IndexedDB read aborted'))});
     const rows=[];for(const [k,v] of result.rows)rows.push([await enc(k),await enc(v)]);result.rows=rows;stores.push(result);
    }
    out.push({name:database.name,version:database.version,stores});
   }finally{database.close()}
  }
  return out;
 }
 async function makeSnapshot(omitHeavy){
  const e=await encoder(omitHeavy),local=Object.create(null);
  for(const k of Object.keys(localStorage).sort()){if(k===META)continue;local[k]=await e.enc(localStorage.getItem(k))}
  const databases=await dumpDatabases(e.enc);
  return {format:'nepse-sathi-full-snapshot',version:1,localStorage:local,indexedDB:databases,nodes:e.nodes,omitted:e.omitted()};
 }
 async function hashBytes(data){const bytes=await crypto.subtle.digest('SHA-256',data);return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')}
 async function fingerprint(text){return hashBytes(new TextEncoder().encode(text))}
 async function chooseFolder(){
  if(config().destination==='desktop'){
   if(!window.NepseDesktop?.chooseBackupFolder)throw Error(tr('Desktop folder picker unavailable.','डेस्कटप फोल्डर पिकर उपलब्ध छैन।'));
   const selected=await window.NepseDesktop.chooseBackupFolder();if(selected){const m=meta();delete m.fingerprint;saveMeta(m);setStatus(tr('Folder selected.','फोल्डर छानियो।'));render()}return;
  }
  if(config().destination==='android'){
   if(!window.NepseAndroid?.chooseBackupFolder)throw Error(tr('Android folder picker unavailable.','एन्ड्रोइड फोल्डर पिकर उपलब्ध छैन।'));
   window.NepseAndroid.chooseBackupFolder();return;
  }
  if(!window.showDirectoryPicker)throw Error(tr('Folder selection is not supported in this browser. Use Download.','यो ब्राउजरमा फोल्डर छान्न मिल्दैन। डाउनलोड प्रयोग गर्नुहोस्।'));
  const h=await window.showDirectoryPicker({mode:'readwrite'});const known=(await readSetting('folders'))||[];let match=null;for(const f of known){try{if(await h.isSameEntry(f.handle)){match=f;break}}catch{}}const id=match?.id||crypto.randomUUID();if(!match){known.push({id,handle:h});await writeSetting('folders',known)}await writeSetting('folder',{handle:h,id});const m=meta();delete m.fingerprint;saveMeta(m);setStatus(tr('Folder selected.','फोल्डर छानियो।'));render();
 }
 async function clearFolder(){if(window.NepseDesktop?.clearBackupFolder)await window.NepseDesktop.clearBackupFolder();if(window.NepseAndroid?.clearBackupFolder)window.NepseAndroid.clearBackupFolder();await writeSetting('folder',null);setStatus(tr('Folder cleared; existing backups were not deleted.','फोल्डर हटाइयो; पुराना ब्याकअप मेटिएका छैनन्।'));render()}
 async function dataBytes(value){if(typeof value==='string')return new TextEncoder().encode(value);if(value instanceof Uint8Array)return value;throw Error('Unsupported backup format')}
 async function folderWrite(name,value){
  const folder=await readSetting('folder');if(!folder?.handle)throw Error(tr('Choose a folder first.','पहिले फोल्डर छान्नुहोस्।'));
  if(await folder.handle.queryPermission({mode:'readwrite'})!=='granted')throw Error(tr('Folder permission expired. Choose the folder again.','फोल्डर अनुमति सकियो। फेरि छान्नुहोस्।'));
  try{await folder.handle.getFileHandle(name);throw Error('Backup filename collision')}catch(e){if(e.name!=='NotFoundError')throw e}
  const handle=await folder.handle.getFileHandle(name,{create:true});try{const w=await handle.createWritable();try{await w.write(value);await w.close()}catch(e){await w.abort();throw e}}catch(e){try{await folder.handle.removeEntry(name)}catch{}throw e}
  let owned=(await readSetting('owned:'+folder.id))||[];owned.push({name,hash:await hashBytes(await dataBytes(value))});await writeSetting('owned:'+folder.id,owned);
  const remaining=[],counts={json:0,xlsx:0};
  for(const item of owned){const n=typeof item==='string'?item:item?.name;const ext=typeof n==='string'&&n.endsWith('.xlsx')?'xlsx':'json';counts[ext]++}
  for(const old of owned){
   const n=typeof old==='string'?old:old?.name,ext=typeof n==='string'&&n.endsWith('.xlsx')?'xlsx':'json';
   if(counts[ext]<=KEEP||!old||typeof old.name!=='string'||!/^nepse-sathi-auto-\d{8}T\d{9}Z-[a-f0-9]{16}\.(json|xlsx)$/.test(old.name)||typeof old.hash!=='string'){remaining.push(old);continue}
   try{const previous=await folder.handle.getFileHandle(old.name),file=await previous.getFile();if(await hashBytes(await file.arrayBuffer())!==old.hash){counts[ext]--;continue}await folder.handle.removeEntry(old.name);counts[ext]--}catch(e){if(e.name!=='NotFoundError')remaining.push(old);else counts[ext]--}
  }
  await writeSetting('owned:'+folder.id,remaining);
 }
 async function write(name,value,destination){
  if(destination==='desktop'){
   if(!window.NepseDesktop?.writeAutomaticBackup)throw Error(tr('Desktop folder unavailable.','डेस्कटप फोल्डर उपलब्ध छैन।'));
   await window.NepseDesktop.writeAutomaticBackup(name,value);return;
  }
  if(destination==='folder')return folderWrite(name,value);
  if(destination==='android'){
   if(!window.NepseAndroid?.writeAutomaticBackup)throw Error(tr('Android backup folder unavailable.','एन्ड्रोइड ब्याकअप फोल्डर उपलब्ध छैन।'));
   const result=JSON.parse(typeof value==='string'?window.NepseAndroid.writeAutomaticBackup(name,value):window.NepseAndroid.writeAutomaticWorkbook(name,excelBackup.toBase64(value)));if(!result.ok)throw Error(result.error||'Android backup failed');return;
  }
  if(window.NepseDesktop?.saveBackupFile){if(!await window.NepseDesktop.saveBackupFile(name,value))throw Error(tr('Save cancelled.','ब्याकअप रोकियो।'));return}
  const mime=typeof value==='string'?'application/json':excelBackup.MIME,url=URL.createObjectURL(new Blob([value],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function snapshotForExport(){
  let snapshot;try{snapshot=await makeSnapshot(false)}catch(e){if(e.code!=='BACKUP_TOO_LARGE')throw e;snapshot=await makeSnapshot(true)}
  let size=new TextEncoder().encode(JSON.stringify(snapshot)).length;
  if(size+256>LIMIT&&!snapshot.omitted){snapshot=await makeSnapshot(true);size=new TextEncoder().encode(JSON.stringify(snapshot)).length}
  if(size+256>LIMIT)throw Error(tr('Backup is still over 32 MB without heavy blobs.','ठूला फाइल हटाउँदा पनि ब्याकअप ३२ एमबीभन्दा ठूलो छ।'));
  return snapshot;
 }
 async function run(force=false){
  if(busy)return;const c=config(),m=meta();if(!force&&!c.enabled)return;
  if(!force&&m.lastAttempt&&Date.now()-m.lastAttempt<INTERVALS[c.minutes])return;
  busy=true;m.lastAttempt=Date.now();saveMeta(m);setStatus(tr('Preparing backup…','ब्याकअप तयार हुँदै…'));
  try{
   if(!crypto.subtle||!crypto.getRandomValues)throw Error(tr('Secure context required for backups.','ब्याकअपका लागि सुरक्षित कनेक्सन चाहिन्छ।'));
   const snapshot=await snapshotForExport(),content=JSON.stringify(snapshot),hash=await fingerprint(content),current=meta();
   if(hash===current.fingerprint){setStatus(tr('No changes since the last backup.','अघिल्लो ब्याकअपपछि कुनै परिवर्तन छैन।'));return}
   const createdAt=new Date().toISOString(),text=JSON.stringify({app:'nepse-sathi',version:3,createdAt,snapshot});
   const workbook=await excelBackup.create(snapshot,createdAt),name=dateName();
   await write(name,text,c.destination);await write(name.replace(/\.json$/,'.xlsx'),workbook,c.destination);
   current.fingerprint=hash;current.lastSuccess=Date.now();saveMeta(current);
   setStatus(snapshot.omitted?tr(`Backup saved; ${snapshot.omitted} large item(s) omitted.`,`ब्याकअप भयो; ${snapshot.omitted} ठूला वस्तु हटाइयो।`):c.destination==='download'?tr('JSON and Excel downloads requested; check your browser downloads.','JSON र एक्सेल डाउनलोड अनुरोध गरियो; ब्राउजर डाउनलोड जाँच्नुहोस्।'):tr('JSON and Excel backups saved.','JSON र एक्सेल ब्याकअप सुरक्षित भयो।'));
  }catch(e){setStatus(tr('Backup failed: ','ब्याकअप भएन: ')+(e.message||String(e)))}finally{busy=false}
 }
 async function restoreSnapshot(snapshot){
  if(!snapshot||snapshot.format!=='nepse-sathi-full-snapshot'||snapshot.version!==1||!Array.isArray(snapshot.nodes)||!Array.isArray(snapshot.indexedDB)||!snapshot.localStorage||typeof snapshot.localStorage!=='object')throw Error(tr('Invalid full backup.','अमान्य पूर्ण ब्याकअप।'));
  if(snapshot.nodes.length>500000||snapshot.indexedDB.length>64)throw Error(tr('Backup graph too large.','ब्याकअप धेरै ठूलो छ।'));
  const OMIT=Symbol('omitted'),nodes=snapshot.nodes,objects=new Array(nodes.length),done=new Set();
  const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  function dec(v){
   if(v===null||typeof v!=='object')return v;
   if('$omitted' in v)return OMIT;if('$undefined' in v)return undefined;if('$bigint' in v)return BigInt(v.$bigint);
   if('$number' in v)return Number(v.$number);
   if(!Number.isInteger(v.$ref)||v.$ref<0||v.$ref>=nodes.length)throw Error('Invalid backup reference');
   const id=v.$ref,n=nodes[id];if(!n||typeof n.type!=='string')throw Error('Invalid backup node');if(done.has(id))return objects[id];done.add(id);
   if(n.type==='omitted-blob'||n.type==='omitted-binary')return objects[id]=OMIT;
   if(n.type==='date')return objects[id]=new Date(n.value);
   if(n.type==='blob')return objects[id]=new Blob([bytes(n.data)],{type:n.mime});
   if(n.type==='file')return objects[id]=new File([bytes(n.data)],n.name,{type:n.mime,lastModified:n.lastModified});
   if(n.type==='regexp')return objects[id]=new RegExp(n.source,n.flags);
   if(n.type==='binary'){const b=bytes(n.data);if(n.kind==='ArrayBuffer')return objects[id]=b.buffer;const allowed={Uint8Array,Uint8ClampedArray,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array,DataView};const C=allowed[n.kind];if(!C)throw Error('Unsupported binary type');return objects[id]=new C(b.buffer)}
   if(n.type==='array'){if(!Array.isArray(n.items)||n.items.length>100000)throw Error('Invalid backup array');const a=[];objects[id]=a;for(const x of n.items)a.push(dec(x));return a}
   if(n.type==='object'){if(!Array.isArray(n.entries)||n.entries.length>10000)throw Error('Invalid backup object');const o=Object.create(null);objects[id]=o;for(const [k,x] of n.entries)o[k]=dec(x);return o}
   if(n.type==='map'){if(!Array.isArray(n.entries)||n.entries.length>100000)throw Error('Invalid backup map');const m=new Map();objects[id]=m;for(const [k,x] of n.entries)m.set(dec(k),dec(x));return m}
   if(n.type==='set'){if(!Array.isArray(n.values)||n.values.length>100000)throw Error('Invalid backup set');const set=new Set();objects[id]=set;for(const x of n.values)set.add(dec(x));return set}
   throw Error('Unsupported backup node');
  }
  function containsOmitted(v,seen=new Set()){
   if(v===OMIT)return true;if(!v||typeof v!=='object'||seen.has(v))return false;seen.add(v);
   if(v instanceof Map)return [...v].some(([k,x])=>containsOmitted(k,seen)||containsOmitted(x,seen));
   if(v instanceof Set)return [...v].some(x=>containsOmitted(x,seen));
   return Object.keys(v).some(k=>containsOmitted(v[k],seen));
  }
  const local=Object.create(null);for(const [k,v] of Object.entries(snapshot.localStorage)){const value=dec(v);if(value!==OMIT&&typeof value!=='string')throw Error('Invalid local storage value');local[k]=value}
  const databases=snapshot.indexedDB.map(d=>{
   if(typeof d.name!=='string'||d.name===DB||!Number.isInteger(d.version)||d.version<1||!Array.isArray(d.stores))throw Error('Invalid database definition');
   return {...d,stores:d.stores.map(s=>{if(typeof s.name!=='string'||!Array.isArray(s.rows)||!Array.isArray(s.indexes)||s.rows.length>250000||s.indexes.length>64)throw Error('Invalid object store');return {...s,keyPath:s.keyPath??null,indexes:s.indexes.slice(0,64).map(ix=>({name:String(ix?.name||''),keyPath:ix&&'keyPath' in ix?ix.keyPath:null,unique:!!ix?.unique,multiEntry:!!ix?.multiEntry})),rows:s.rows.map(([k,v])=>[dec(k),dec(v)])}})};
  });
  if(!confirm(tr('Restore this full backup? Matching IndexedDB databases will be replaced. Other tabs may need to close. A safety backup of the current data will be downloaded first.','यो पूर्ण ब्याकअप फर्काउने? मिल्ने IndexedDB बदलिनेछ। अन्य ट्याब बन्द गर्नुहोस्। पहिले हालको डाटाको सुरक्षात्मक ब्याकअप डाउनलोड हुनेछ।')+(snapshot.omitted?tr(' Some large items were omitted and will not be restored.',' केही ठूला वस्तु ब्याकअपमा छैनन्।'):'')))return;
  // Safety net: a restore deletes each target database before rewriting it, so
  // capture the current state first and hand it to the user as a downloadable backup.
  try{
   const safety=await makeSnapshot(true);
   const payload=JSON.stringify({app:'nepse-sathi',version:3,createdAt:new Date().toISOString(),snapshot:safety});
   if(window.NepseAndroid)window.NepseAndroid.saveBackup(payload);
   else if(window.NepseDesktop?.saveBackupFile)await window.NepseDesktop.saveBackupFile(`nepse-sathi-safety-${new Date().toISOString().replace(/[-:.]/g,'')}.json`,payload);
   else{const url=URL.createObjectURL(new Blob([payload],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=`nepse-sathi-safety-${new Date().toISOString().replace(/[-:.]/g,'')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  }catch(e){if(!confirm(tr('Safety backup failed. Restore anyway?','सुरक्षा ब्याकअप भएन। फेरि पनि फर्काउने?')))return}
  for(const d of databases){
   await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(d.name);r.onsuccess=resolve;r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other tabs before restoring '+d.name))});
   const database=await new Promise((resolve,reject)=>{const r=indexedDB.open(d.name,d.version);r.onupgradeneeded=()=>{for(const s of d.stores){const options={autoIncrement:!!s.autoIncrement};if(s.keyPath!==null)options.keyPath=s.keyPath;const store=r.result.createObjectStore(s.name,options);for(const i of s.indexes)store.createIndex(i.name,i.keyPath,{unique:!!i.unique,multiEntry:!!i.multiEntry})}};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other tabs before restoring '+d.name))});
   try{for(const s of d.stores){await new Promise((resolve,reject)=>{const tx=database.transaction(s.name,'readwrite'),store=tx.objectStore(s.name);for(const [k,v] of s.rows){if(containsOmitted(k)||containsOmitted(v))continue;if(store.keyPath===null)store.put(v,k);else store.put(v)}tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Restore aborted'))})}}finally{database.close()}
  }
  // Never erase omitted values or our folder/retention metadata. Other keys are restored as captured.
  for(const [k,v] of Object.entries(local))if(v!==OMIT&&k!==META)localStorage.setItem(k,v);
  const restored=config();restored.enabled=false;localStorage.setItem(CONFIG,JSON.stringify(restored));
  const m=meta();delete m.fingerprint;saveMeta(m);
  alert(tr('Backup restored. Automatic backup has been disabled; reload to apply all settings.','ब्याकअप फर्कियो। स्वचालित ब्याकअप बन्द गरिएको छ; सबै सेटिङ लागू गर्न पुन: खोल्नुहोस्।'));
 }
 function install(){
  const original=render;render=()=>{original();if(tab!=='port'&&tab!=='backup')return;const c=config(),v=document.getElementById('view');
   v.insertAdjacentHTML('beforeend',`<div class="box"><h2>${tr('Automatic backup','स्वचालित ब्याकअप')}</h2><p><small>${tr('Runs only while the app is open. Backups contain local app data; keep them private.','एप खुला हुँदा मात्र चल्छ। ब्याकअपमा स्थानीय डाटा हुन्छ; सुरक्षित राख्नुहोस्।')}</small></p><p><label><input type="checkbox" id="auto-enabled" ${c.enabled?'checked':''}> ${tr('Enable automatic backup','स्वचालित ब्याकअप सक्षम गर्नुहोस्')}</label></p><div class="form"><label>${tr('Interval','अन्तराल')}<select id="auto-interval"><option value="30">30 min</option><option value="60">1 h</option><option value="360">6 h</option><option value="1440">${tr('Daily','दैनिक')}</option></select></label><label>${tr('Destination','गन्तव्य')}<select id="auto-dest"><option value="download">${tr('Browser download','ब्राउजर डाउनलोड')}</option><option value="folder">${tr('Sync folder','सिंक फोल्डर')}</option>${window.NepseAndroid?`<option value="android">${tr('Android folder','एन्ड्रोइड फोल्डर')}</option>`:''}${window.NepseDesktop?`<option value="desktop">${tr('Desktop sync folder','डेस्कटप सिंक फोल्डर')}</option>`:''}</select></label></div><p class="bar"><button id="auto-choose">${tr('Choose folder','फोल्डर छान्नुहोस्')}</button><button id="auto-clear">${tr('Clear folder','फोल्डर हटाउनुहोस्')}</button><button id="auto-now">${tr('Back up now','अहिले ब्याकअप')}</button></p><small>${tr('Choose Documents/Backups on Android. Folder backups retain up to 45 app-created files; browser downloads cannot be cleaned automatically. Folder permission may need to be renewed.','एन्ड्रोइडमा Documents/Backups छान्नुहोस्। फोल्डरमा एपले बनाएका ४५ फाइल राखिन्छन्; डाउनलोड स्वतः हट्दैन।')}</small><p role="status" id="auto-status"></p></div>`);
   document.getElementById('auto-interval').value=String(c.minutes);document.getElementById('auto-dest').value=c.destination;document.getElementById('auto-status').textContent=message||(meta().lastSuccess?tr('Last backup: ','अन्तिम ब्याकअप: ')+new Date(meta().lastSuccess).toLocaleString(ne?'ne-NP':'en-US'):tr('No backup run yet.','अहिलेसम्म ब्याकअप भएको छैन।'));
   const save=()=>{const next={enabled:document.getElementById('auto-enabled').checked,minutes:+document.getElementById('auto-interval').value,destination:document.getElementById('auto-dest').value};localStorage.setItem(CONFIG,JSON.stringify(next));const m=meta();if(next.destination!==c.destination)delete m.fingerprint;m.lastAttempt=0;saveMeta(m);setStatus(tr('Settings saved.','सेटिङ सुरक्षित भयो।'));if(next.enabled)run()};
   for(const id of ['auto-enabled','auto-interval','auto-dest'])document.getElementById(id).onchange=save;
   document.getElementById('auto-choose').onclick=()=>chooseFolder().catch(e=>{if(e.name!=='AbortError')setStatus(e.message)});
   document.getElementById('auto-clear').onclick=()=>clearFolder().catch(e=>setStatus(e.message));
   document.getElementById('auto-now').onclick=()=>run(true);
  };
  if(!timer)timer=setInterval(()=>run(),60000);
 }
 function folderChosen(ok){if(ok){const m=meta();delete m.fingerprint;saveMeta(m)}setStatus(ok?tr('Android folder selected.','एन्ड्रोइड फोल्डर छानियो।'):tr('No folder selected.','फोल्डर छानिएन।'));render()}
 return {install,run,folderChosen,makeSnapshot,snapshotForExport,folderWrite,dateName,restoreSnapshot};
})();
