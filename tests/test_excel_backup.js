const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const ExcelJS=require('../static/vendor/exceljs.min.js');const {indexedDB}=require('fake-indexeddb');const {webcrypto}=require('node:crypto');
class Storage{getItem(k){return Object.hasOwn(this,k)?this[k]:null}setItem(k,v){this[k]=String(v)}}
const localStorage=new Storage();localStorage.setItem('port',JSON.stringify([{s:'NABIL',q:5,p:200}]));localStorage.setItem('watchlist',JSON.stringify(['NABIL']));
const ctx=vm.createContext({console,ExcelJS,indexedDB,crypto:webcrypto,localStorage,Blob,File,TextEncoder,Uint8Array,Uint8ClampedArray,Int8Array,Uint16Array,Int16Array,Uint32Array,Int32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array,DataView,ArrayBuffer,Date,Map,Set,Object,Array,Number,String,Promise,RegExp,Symbol,JSON,btoa,atob,T:e=>e,confirm:()=>true,alert:()=>{},document:{getElementById:()=>null},setTimeout,setInterval:()=>1});ctx.window=ctx;
for(const p of ['static/price-history.js','static/excel-backup.js','static/auto-backup.js'])vm.runInContext(fs.readFileSync(p,'utf8'),ctx);
const prices=vm.runInContext('priceHistory',ctx),excel=vm.runInContext('excelBackup',ctx),backup=vm.runInContext('autoBackup',ctx);
(async()=>{
 await prices.record([{symbol:'NABIL',as_of:'2025-01-01',price:505},{symbol:'EBL',as_of:'2024-12-31',price:300}], '2025-01-01');
 await prices.record([{symbol:'NABIL',as_of:'2025-01-01',price:506},{symbol:'NABIL',as_of:'2025-01-02',price:510}], '2025-01-02');
 await prices.record([{symbol:'OTHER',price:10}], '2025-01-02'); // No reliable per-symbol date.
 const rows=await prices.all();assert.equal(rows.length,3);assert.equal(rows.find(x=>x.symbol==='NABIL'&&x.date==='2025-01-01').price,506);
 const snap=await backup.makeSnapshot(false),created='2025-01-03T00:00:00.000Z';
 snap.localStorage.note='🙂';let raw=JSON.stringify({app:'nepse-sathi',version:3,createdAt:created,snapshot:snap});const pad=(29999-raw.indexOf('🙂')%30000+30000)%30000;snap.localStorage.note='x'.repeat(pad)+'🙂';
 raw=JSON.stringify({app:'nepse-sathi',version:3,createdAt:created,snapshot:snap});assert.equal(raw.indexOf('🙂')%30000,29999);
 const out=await excel.create(snap,created);
 const buf=out.buffer.slice(out.byteOffset,out.byteOffset+out.byteLength),wb=new ExcelJS.Workbook();await wb.xlsx.load(buf);
 const sheet=wb.getWorksheet('Daily Prices');assert.equal(sheet.rowCount,4);assert.equal(sheet.getCell('A2').value,'2024-12-31');assert.equal(sheet.getCell('B2').value,'EBL');
 assert.equal(wb.getWorksheet('Portfolio').getCell('A2').value,'NABIL');
 const restored=await excel.parse(buf);assert.equal(restored.format,'nepse-sathi-full-snapshot');assert.equal(restored.localStorage.note,snap.localStorage.note);
 localStorage.setItem('port','[]');await backup.restoreSnapshot(restored);assert.match(localStorage.getItem('port'),/NABIL/);assert.equal((await prices.all()).length,3);
 await assert.rejects(excel.parse(new Uint8Array([1,2,3]).buffer),/Invalid/);
 console.log('Excel backup, price history and restore tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
