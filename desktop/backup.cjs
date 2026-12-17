'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const NAME=/^nepse-sathi-auto-\d{8}T\d{9}Z-[a-f0-9]{16}\.(json|xlsx)$/;
const LIMIT=32*1024*1024,KEEP=45;
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function createBackupStore(userData){
 const file=path.join(userData,'desktop-backup-settings.json');
 async function read(){try{const value=JSON.parse(await fs.readFile(file,'utf8'));return value&&typeof value==='object'?value:{}}catch(e){if(e.code==='ENOENT')return {};throw e}}
 async function save(data){await fs.mkdir(userData,{recursive:true});const temp=path.join(userData,`.backup-settings-${crypto.randomBytes(8).toString('hex')}.tmp`);try{await fs.writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600});await fs.rename(temp,file)}catch(e){await fs.rm(temp,{force:true});throw e}}
 async function choose(folder){const canonical=await fs.realpath(folder);const stat=await fs.stat(canonical);if(!stat.isDirectory())throw Error('Select a folder');const settings=await read();settings.folder=canonical;settings.owned=settings.owned||{};await save(settings)}
 async function clear(){const settings=await read();delete settings.folder;await save(settings)}
 async function write(name,data){
  if(typeof name!=='string'||!NAME.test(name))throw Error('Invalid backup name');
  if(typeof data!=='string'&&!(data instanceof Uint8Array))throw Error('Invalid backup data');
  const bytes=typeof data==='string'?Buffer.from(data,'utf8'):Buffer.from(data);
  if(bytes.length>LIMIT)throw Error('Backup exceeds 32 MB');
  const settings=await read(),folder=settings.folder;if(!folder)throw Error('Choose a backup folder first');
  const dest=path.join(folder,name);let handle;
  try{handle=await fs.open(dest,'wx',0o600);await handle.writeFile(bytes);await handle.sync();await handle.close();handle=null}
  catch(e){if(handle){try{await handle.close()}catch{}try{await fs.unlink(dest)}catch{}}throw e}
  settings.owned=settings.owned||{};const owned=Array.isArray(settings.owned[folder])?settings.owned[folder]:[];
  owned.push({name,hash:hash(bytes)});settings.owned[folder]=owned;await save(settings);
  const counts={json:0,xlsx:0};for(const x of owned)if(NAME.test(x.name||''))counts[path.extname(x.name).slice(1)]++;
  const keep=[];for(const item of owned){
   const match=NAME.exec(item.name||'');if(!match||typeof item.hash!=='string'||counts[match[1]]<=KEEP){keep.push(item);continue}
   try{const target=path.join(folder,item.name),stat=await fs.lstat(target);if(!stat.isFile()||stat.isSymbolicLink()){keep.push(item);continue}
    if(hash(await fs.readFile(target))!==item.hash){counts[match[1]]--;continue}
    await fs.unlink(target);counts[match[1]]--;
   }catch(e){if(e.code==='ENOENT')counts[match[1]]--;else keep.push(item)}
  }
  settings.owned[folder]=keep;await save(settings);
 }
 return {choose,clear,write};
}
module.exports={createBackupStore};
