const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const {indexedDB}=require('fake-indexeddb');
const html=fs.readFileSync('static/index.html','utf8');
const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://example.test/',pretendToBeVisual:true});
const win=dom.window,ctx=dom.getInternalVMContext();
Object.defineProperty(win,'indexedDB',{value:indexedDB});
win.fetch=async()=>({ok:true,status:200,json:async()=>({date:null,stocks:[]})});
win.alert=()=>{};win.confirm=()=>true;win.scrollTo=()=>{};win.setInterval=()=>1;
win.TextEncoder=TextEncoder;win.TextDecoder=TextDecoder;
const paths={'/bs-calendar-data.js':'static/bs-calendar-data.js','/calendar.js':'static/calendar.js','/extra.js':'static/extra.js','/portfolio-tools.js':'static/portfolio-tools.js','/exceljs.min.js':'static/vendor/exceljs.min.js','/price-history.js':'static/price-history.js','/excel-backup.js':'static/excel-backup.js','/auto-backup.js':'static/auto-backup.js'};
for(const script of win.document.querySelectorAll('script')){
 const source=script.src?fs.readFileSync(paths[new URL(script.src).pathname],'utf8'):script.textContent;
 vm.runInContext(source,ctx);
}
const pause=()=>new Promise(r=>setTimeout(r,20));
(async()=>{
 await pause();
 assert.equal(win.document.querySelector('#backup-open').textContent,'Backup');
 win.document.querySelector('#backup-open').click();
 assert.ok(win.document.querySelector('#excel-bk'),'Excel backup button missing');
 assert.ok(win.document.querySelector('#restore-excel'),'Excel restore input missing');
 assert.ok(win.document.querySelector('#restore-json'),'JSON restore input missing');
 assert.ok(win.document.querySelector('#auto-enabled'),'Automatic backup controls missing');
 vm.runInContext('window.didExport=false;excelBackup.download=()=>{window.didExport=true}',ctx);
 win.document.querySelector('#excel-bk').click();assert.equal(win.didExport,true);
 vm.runInContext('window.didRestore=false;excelBackup.parse=async()=>({format:"test"});autoBackup.restoreSnapshot=async s=>{window.didRestore=s.format==="test"}',ctx);
 const file={name:'backup.xlsx',size:20,arrayBuffer:async()=>new ArrayBuffer(2)},input=win.document.querySelector('#restore-excel');
 Object.defineProperty(input,'files',{value:[file],configurable:true});input.dispatchEvent(new win.Event('change',{bubbles:true}));await pause();assert.equal(win.didRestore,true);
 win.document.querySelector('#lang').click();assert.match(win.document.querySelector('#excel-bk').textContent,/एक्सेल/);
 win.document.querySelector('[data-t="port"]').click();assert.ok(win.document.querySelector('#excel-bk'));assert.ok(win.document.querySelector('#csv'));
 dom.window.close();console.log('Live-page backup controls and Excel restore interaction passed');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
