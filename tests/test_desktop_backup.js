const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createBackupStore}=require('../desktop/backup.cjs');
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'nepse-desktop-'));
 try{
  const dir=path.join(root,'sync'),data=path.join(root,'data');await fs.mkdir(dir);
  const store=createBackupStore(data),name=i=>'nepse-sathi-auto-20250101T000000000Z-'+i.toString(16).padStart(16,'0')+'.json';
  await assert.rejects(store.write(name(0),'no folder'),/Choose/);await store.choose(dir);
  await fs.writeFile(path.join(dir,'manual.json'),'manual');
  await store.write(name(0),'original');await fs.writeFile(path.join(dir,name(0)),'user edited');
  for(let i=1;i<47;i++)await store.write(name(i),JSON.stringify({i}));
  const files=await fs.readdir(dir);assert.equal(files.length,47);assert.equal(await fs.readFile(path.join(dir,name(0)),'utf8'),'user edited');assert.equal(await fs.readFile(path.join(dir,'manual.json'),'utf8'),'manual');
  await assert.rejects(store.write('../manual.json','bad'),/Invalid/);
  await assert.rejects(store.write(name(46),'no overwrite'),e=>e.code==='EEXIST');
  await store.clear();await assert.rejects(store.write(name(99),'no folder'),/Choose/);
  assert.equal((await fs.readdir(dir)).length,47);
  console.log('Desktop folder backup and retention tests passed');
 }finally{await fs.rm(root,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
