/* Excel workbook is a readable report plus a chunked, canonical full snapshot. */
const excelBackup=(()=>{
 const MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',MAX=32*1024*1024,CHUNK=30000;
 const tr=(en,np)=>typeof T==='function'?T(en,np):en;
 function readLocal(snapshot,key,fallback){try{const s=snapshot.localStorage[key];return typeof s==='string'?JSON.parse(s):fallback}catch{return fallback}}
 function heading(sheet,columns){sheet.columns=columns;sheet.views=[{state:'frozen',ySplit:1}];const row=sheet.getRow(1);row.font={bold:true,color:{argb:'FFFFFFFF'}};row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF263E8E'}};row.height=23;sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:columns.length}}}
 function cells(sheet,values){const row=sheet.getRow(sheet.rowCount+1);values.forEach((v,i)=>row.getCell(i+1).value=v)}
 async function create(snapshot,createdAt=new Date().toISOString()){
  if(!window.ExcelJS)throw Error(tr('Excel library is unavailable.','एक्सेल उपलब्ध छैन।'));
  const wb=new ExcelJS.Workbook();wb.creator='NEPSE Sathi';wb.created=new Date(createdAt);
  const info=wb.addWorksheet('About');for(const row of [['NEPSE Sathi backup'],['Created (UTC)',createdAt],['Prices','Observed on this device when the market was loaded or synced; not complete market history.'],['Restore','Use the NEPSE Sathi restore control. It reads the Snapshot sheet; edits to report sheets are not imported.'],['Omitted large items',snapshot.omitted||0]])cells(info,row);info.getColumn(1).width=25;info.getColumn(2).width=95;
  const prices=wb.addWorksheet('Daily Prices');heading(prices,[{header:'Market date (AD)',key:'date',width:22},{header:'Symbol',key:'symbol',width:18},{header:'Closing price (NPR)',key:'price',width:24}]);
  const daily=priceHistory.fromSnapshot(snapshot);for(const p of daily)prices.addRow({date:p.date,symbol:p.symbol,price:p.price});prices.getColumn(3).numFmt='#,##0.00';
  const portfolio=wb.addWorksheet('Portfolio');heading(portfolio,[{header:'Symbol',key:'s',width:20},{header:'Units',key:'q',width:18},{header:'Buy price (NPR)',key:'p',width:22}]);const holdings=readLocal(snapshot,'port',[]);if(Array.isArray(holdings))for(const h of holdings)portfolio.addRow({s:String(h.s||''),q:Number(h.q)||0,p:Number(h.p)||0});
  const watch=wb.addWorksheet('Watchlist');heading(watch,[{header:'Symbol',key:'symbol',width:24}]);const watchlist=readLocal(snapshot,'watchlist',[]);if(Array.isArray(watchlist))for(const s of watchlist)watch.addRow({symbol:String(s)});
  const paper=wb.addWorksheet('Paper Account');const account=readLocal(snapshot,'paper',{});for(const row of [['Cash (NPR)',Number(account.cash)||0],[''],['Symbol','Units','Average cost']])cells(paper,row);if(Array.isArray(account.hold))for(const h of account.hold)cells(paper,[String(h.s||''),Number(h.q)||0,Number(h.p)||0]);paper.getColumn(1).width=24;paper.getColumn(2).width=20;paper.getColumn(3).width=20;
  const raw=wb.addWorksheet('Snapshot');cells(raw,['NEPSE_SATHI_SNAPSHOT_V1']);const json=JSON.stringify({app:'nepse-sathi',version:3,createdAt,snapshot});for(let i=0;i<json.length;){let end=Math.min(i+CHUNK,json.length);if(end<json.length&&/[\uD800-\uDBFF]/.test(json[end-1]))end--;cells(raw,[json.slice(i,end)]);i=end;}raw.getColumn(1).width=40;
  const bytes=new Uint8Array(await wb.xlsx.writeBuffer());if(bytes.byteLength>MAX)throw Error(tr('Excel workbook exceeds 32 MB.','एक्सेल फाइल ३२ एमबीभन्दा ठूलो छ।'));inspectZip(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));return bytes;
 }
 function inspectZip(buffer){
  const v=new DataView(buffer),length=v.byteLength;let end=-1;
  for(let i=length-22;i>=Math.max(0,length-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===length){end=i;break}
  if(end<0)throw Error('Invalid Excel archive');
  const count=v.getUint16(end+10,true),offset=v.getUint32(end+16,true),size=v.getUint32(end+12,true);
  if(count===65535||offset===0xffffffff||size===0xffffffff||count>5000||offset+size>end)throw Error('Unsupported Excel archive');
  let pos=offset,total=0;for(let i=0;i<count;i++){
   if(pos+46>end||v.getUint32(pos,true)!==0x02014b50)throw Error('Invalid Excel archive directory');
   const flags=v.getUint16(pos+8,true),uncompressed=v.getUint32(pos+24,true),compressed=v.getUint32(pos+20,true);
   if((flags&1)||uncompressed===0xffffffff||compressed===0xffffffff||uncompressed>64*1024*1024)throw Error('Unsupported Excel archive entry');
   total+=uncompressed;if(total>128*1024*1024)throw Error('Excel archive is too large to restore safely');
   pos+=46+v.getUint16(pos+28,true)+v.getUint16(pos+30,true)+v.getUint16(pos+32,true);if(pos>offset+size)throw Error('Invalid Excel archive directory');
  }
 }
 async function parse(buffer){
  if(!window.ExcelJS)throw Error('Excel library unavailable');if(buffer.byteLength>MAX)throw Error(tr('Excel file exceeds 32 MB.','एक्सेल फाइल ३२ एमबीभन्दा ठूलो छ।'));
  inspectZip(buffer);const wb=new ExcelJS.Workbook();await wb.xlsx.load(buffer);const s=wb.getWorksheet('Snapshot');if(!s||s.getCell('A1').value!=='NEPSE_SATHI_SNAPSHOT_V1')throw Error(tr('Not a NEPSE Sathi Excel backup.','यो नेप्से साथीको एक्सेल ब्याकअप होइन।'));
  const parts=[];let total=0;for(let i=2;i<=s.rowCount;i++){const part=s.getCell(i,1).value;if(typeof part!=='string'||part.length>CHUNK)throw Error('Invalid snapshot chunk');total+=part.length;if(total>MAX)throw Error('Snapshot too large');parts.push(part)}
  const j=JSON.parse(parts.join(''));if(j?.app!=='nepse-sathi'||j.version!==3||!j.snapshot)throw Error('Invalid snapshot');return j.snapshot;
 }
 async function download(){
  try{const snapshot=await autoBackup.snapshotForExport();if(snapshot.omitted&&!confirm(tr('Some large items are omitted from this backup. Continue?','यो ब्याकअपबाट केही ठूला वस्तु हटाइएका छन्। जारी राख्ने?')))return;const bytes=await create(snapshot),name='nepse-sathi-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+'.xlsx';
   if(window.NepseAndroid?.saveExcelBackup){window.NepseAndroid.saveExcelBackup(name,toBase64(bytes));return}
   if(window.NepseDesktop?.saveBackupFile){await window.NepseDesktop.saveBackupFile(name,bytes);return}
   const url=URL.createObjectURL(new Blob([bytes],{type:MIME})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){alert(tr('Excel backup failed: ','एक्सेल ब्याकअप भएन: ')+(e.message||e))}
 }
 function toBase64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
 return {create,parse,download,toBase64,MIME};
})();
