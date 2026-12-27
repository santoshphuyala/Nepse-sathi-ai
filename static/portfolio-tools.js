// Features shared by the server UI and the standalone mobile page.
let FIN=null;
async function fundamentals(sym){
 if(!FIN){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),15000);let json;
  try{const response=await fetch(FEED+'company/financials.json',{signal:ctl.signal});if(!response.ok)throw Error('Financial data unavailable');const len=+response.headers.get('content-length');if(len>32*1024*1024)throw Error('Financial data too large');const text=await response.text();if(new TextEncoder().encode(text).length>32*1024*1024)throw Error('Financial data too large');json=JSON.parse(text)}finally{clearTimeout(timer)}
  if(!Array.isArray(json))throw Error('Invalid financial data');
  FIN=json;
 }
 const reports=FIN.find(x=>x.symbol===sym)?.reports;
 if(!Array.isArray(reports))return null;
 const quarter=r=>String(r.fy||'')+({First:1,Second:2,Third:3,Fourth:4}[(r.quarter||'').split(' ')[0]]||0);
 return reports.slice().sort((a,b)=>quarter(b).localeCompare(quarter(a)))[0]||null;
}
function cleanHoldings(a){
 return (Array.isArray(a)?a:[]).filter(h=>h&&typeof h.s==='string'&&/^[A-Z0-9]+$/.test(h.s)&&Number.isFinite(+h.q)&&+h.q>0&&Number.isFinite(+h.p)&&+h.p>=0).map(h=>({s:h.s,q:+h.q,p:+h.p}));
}
function csvRows(text){
 const rows=[];let row=[],cell='',quoted=false;
 text=String(text).replace(/^\uFEFF/,'');
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++}else if(c==='"')quoted=false;else cell+=c}
  else if(c==='"'&&cell==='')quoted=true;
  else if(c===','){row.push(cell.trim());cell=''}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell=''}
  else cell+=c;
 }
 if(quoted)throw Error(T('Unclosed quoted CSV field','CSV मा उद्धरण चिन्ह बन्द भएको छैन'));
 row.push(cell.trim());if(row.some(Boolean))rows.push(row);
 return rows;
}
function importCSV(text){
 if(text.length>8*1024*1024)throw Error(T('CSV exceeds 8 MB','CSV ८ एमबीभन्दा ठूलो छ'));const rows=csvRows(text);if(!rows.length)throw Error(T('Empty CSV file','CSV फाइल खाली छ'));
 const head=rows[0].map(h=>h.toLowerCase()),col=(...keys)=>head.findIndex(h=>keys.some(k=>h.includes(k)));
 const s=col('scrip','symbol'),q=col('current balance','wacc calculated quantity','quantity'),p=col('wacc rate');
 if(s<0||q<0)throw Error(T('Scrip / quantity columns not found','सिम्बोल / कित्ता स्तम्भ भेटिएन'));
 const old=get('port'),num=v=>Number(String(v||'').replace(/,/g,''));
 const got=cleanHoldings(rows.slice(1).map(r=>{const sym=(r[s]||'').trim().toUpperCase();return {s:sym,q:num(r[q]),p:p<0?(old.find(h=>h.s===sym)?.p||0):num(r[p])}}));
 if(!got.length)throw Error(T('No valid holdings found','वैध सेयर भेटिएन'));
 // Keep only the last row for each symbol and preserve unrelated existing holdings.
 const unique=Array.from(new Map(got.map(h=>[h.s,h])).values());
 put('port',[...old.filter(h=>!unique.some(g=>g.s===h.s)),...unique]);return unique.length;
}
async function backup(){
 const payload={app:'nepse-sathi',version:2,port:get('port'),paper:acct(),watchlist:watchSymbols(),language:ne?'ne':'en',calendar:calendarMode,priceAlerts:get('nepse_price_alerts_v1'),sales:get('nepse_sales_v1'),ledger:get('nepse_ledger_v1'),alertHistory:get('nepse_alert_history_v1')};
 if(window.NepseAndroid){window.NepseAndroid.saveBackup(JSON.stringify(payload));return}
 if(window.NepseDesktop?.saveBackupFile){try{await window.NepseDesktop.saveBackupFile(`nepse-sathi-backup-${new Date().toISOString().slice(0,10)}.json`,JSON.stringify(payload))}catch(e){alert(T('Backup failed: ','ब्याकअप भएन: ')+(e.message||e))}return}
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(payload)],{type:'application/json'}));
 a.href=url;a.download=`nepse-sathi-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function restore(text){
 const j=JSON.parse(text);
 if(j?.app==='nepse-sathi'&&j.version===3&&j.snapshot)return autoBackup.restoreSnapshot(j.snapshot);
 if(!j||j.app!=='nepse-sathi'||!Array.isArray(j.port)||!j.paper||!Array.isArray(j.paper.hold)||!Array.isArray(j.paper.log)||!Number.isFinite(+j.paper.cash)||+j.paper.cash<0)throw Error(T('Invalid NEPSE Sathi backup','अमान्य नेप्से साथी ब्याकअप'));
 if((j.priceAlerts!==undefined&&(!Array.isArray(j.priceAlerts)||!j.priceAlerts.every(validAlert)))||(j.sales!==undefined&&(!Array.isArray(j.sales)||!j.sales.every(validSale))))throw Error(T('Backup contains invalid alert or sale records','ब्याकअपमा अमान्य सूचना वा बिक्री छ'));
 if(j.alertHistory!==undefined&&(!Array.isArray(j.alertHistory)||!j.alertHistory.every(h=>h&&typeof h.key==='string'&&typeof h.s==='string'&&/^[A-Z0-9]{1,20}$/.test(h.s)&&Number.isFinite(h.price)&&h.price>0&&typeof h.asOf==='string'&&typeof h.triggeredAt==='string')))throw Error(T('Backup contains invalid alert history','ब्याकअपमा अमान्य सूचना इतिहास छ'));
 if(j.ledger!==undefined){try{if(!Array.isArray(j.ledger))throw Error();ledgerReplay(j.ledger)}catch{throw Error(T('Backup contains invalid ledger records','ब्याकअपमा अमान्य लेजर छ'))}}
 const port=cleanHoldings(j.port),hold=cleanHoldings(j.paper.hold);
 if(port.length!==j.port.length||hold.length!==j.paper.hold.length)throw Error(T('Backup contains invalid holdings','ब्याकअपमा अमान्य सेयर छन्'));
 if(!confirm(T('Replace current portfolio and paper account with this backup?','ब्याकअपले हालको पोर्टफोलियो र अभ्यास खाता बदल्ने?')))return;
 put('port',port);put('paper',{cash:+j.paper.cash,hold,log:j.paper.log.map(String)});
 if(j.priceAlerts!==undefined)put('nepse_price_alerts_v1',j.priceAlerts);if(j.sales!==undefined)put('nepse_sales_v1',j.sales);if(j.ledger!==undefined)put('nepse_ledger_v1',j.ledger);if(j.alertHistory!==undefined)put('nepse_alert_history_v1',j.alertHistory);
 if(Array.isArray(j.watchlist))put('watchlist',j.watchlist.filter(x=>typeof x==='string'&&/^[A-Z0-9]{1,20}$/.test(x)));
 const storageErr=typeof takeStorageError==='function'?takeStorageError():null;
 if(storageErr)throw Error(T('Could not save restored data on this device (storage full or blocked).','डिभाइसमा पुनर्स्थापित डाटा सुरक्षित गर्न सकिएन (भण्डारण पूर्ण वा अवरुद्ध)।'));
 if(j.language==='en'||j.language==='ne'){ne=j.language==='ne';localStorage.setItem('language',j.language)}
 if(j.calendar==='ad'||j.calendar==='bs'){calendarMode=j.calendar;localStorage.setItem('calendar',j.calendar)}
}
function installPortfolioTools(){
 const originalRender=render,originalOpen=open_;
 render=()=>{originalRender();if(tab!=='port'&&tab!=='backup')return;
  const csv=tab==='port'?`<p><label><b>${T('Import Meroshare CSV','मेरोसेयर CSV ल्याउनुहोस्')}</b><br><small>${T('My Shares or My WACC report','My Shares वा My WACC रिपोर्ट')}</small><br><input type="file" id="csv" accept=".csv,text/csv"></label></p>`:'';
  $('#view').insertAdjacentHTML('afterbegin',`<section class="box backup-panel"><h2>${T('Backup & restore','ब्याकअप र पुनर्स्थापना')}</h2><p><small>${T('Export a backup or restore a file saved by NEPSE Sathi. Backups are unencrypted files containing your portfolio data — keep them private and store them somewhere safe.','ब्याकअप सुरक्षित गर्नुहोस् वा पहिलेको फाइल फर्काउनुहोस्। ब्याकअपहरू इन्क्रिप्ट नगरिएका फाइल हुन् जसमा तपाईंको पोर्टफोलियो डाटा हुन्छ — गोप्य राख्नुहोस् र सुरक्षित ठाउँमा भण्डारण गर्नुहोस्।')}</small></p>${csv}<div class="backup-actions"><button id="excel-bk" class="on">${T('Excel backup (.xlsx)','एक्सेल ब्याकअप (.xlsx)')}</button><button id="bk">${T('JSON backup','JSON ब्याकअप')}</button></div><div class="backup-restores"><label class="backup-file"><b>${T('Restore Excel (.xlsx)','एक्सेल फर्काउनुहोस् (.xlsx)')}</b><input type="file" id="restore-excel" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label><label class="backup-file"><b>${T('Restore JSON','JSON फर्काउनुहोस्')}</b><input type="file" id="restore-json" accept=".json,application/json"></label></div><p><small>${T('Excel includes observed daily prices. Restore reads the Snapshot sheet.','एक्सेलमा सुरक्षित दैनिक मूल्य हुन्छ। पुनर्स्थापनाले Snapshot पाना प्रयोग गर्छ।')}</small></p></section>`);
  $('#bk').onclick=backup;$('#excel-bk').onclick=()=>excelBackup.download();
  if(tab==='port')$('#csv').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;const count=importCSV(await file.text());if(count)alert(T(`Imported ${count} shares`,`${count} सेयर थपियो`));render()}catch(x){alert(x.message)}};
  const read=(id,isExcel)=>$(id).onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>(isExcel?32:16)*1024*1024)throw Error(T('Backup exceeds 32 MB','ब्याकअप ३२ एमबीभन्दा ठूलो छ'));if(isExcel){if(!/\.xlsx$/i.test(file.name))throw Error(T('Choose an .xlsx backup','एक .xlsx ब्याकअप छान्नुहोस्'));const snapshot=await excelBackup.parse(await file.arrayBuffer());await autoBackup.restoreSnapshot(snapshot)}else await restore(await file.text());render()}catch(x){alert(x.message)}};
  read('#restore-excel',true);read('#restore-json',false);
 };
 open_=async sym=>{await originalOpen(sym);const d=$('dialog');
  d.insertAdjacentHTML('beforeend',`<div class="box" id="fin">${T('Loading fundamentals…','आधारभूत विवरण ल्याउँदै…')}</div>`);const el=d.querySelector('#fin');
  try{const f=await fundamentals(sym),s=data.find(x=>x.symbol===sym),v=x=>x===null||x===undefined||x===''?'—':esc(x),ratio=x=>Number.isFinite(+x)&&+x>0&&s?(s.price/+x).toFixed(2):'—';
   el.innerHTML=f?`<h2>${T('Fundamentals','आधारभूत विवरण')}</h2><small>${esc(f.type||'')} ${esc(f.quarter||'')} ${esc(f.fy_nepali||'')}</small><p>EPS ${v(f.eps)} · P/E ${ratio(f.eps)}<br>${T('Book value','प्रति सेयर नेटवर्थ')} ${v(f.net_worth_per_share)} · P/BV ${ratio(f.net_worth_per_share)}</p><small>${T('Third-party data; verify before acting.','तेस्रो पक्षको डाटा; प्रयोग अघि पुष्टि गर्नुहोस्।')}</small>`:T('No fundamentals available','विवरण उपलब्ध छैन')}
  catch{el.textContent=T('Could not load fundamentals','विवरण ल्याउन सकिएन')}
 };
}
