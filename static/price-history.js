/* Prices observed by this installation; never invent missing trading dates. */
const priceHistory=(()=>{
 const DB='nepse-price-history',STORE='daily';
 function open(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE,{keyPath:['date','symbol']});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
 async function record(stocks,fallbackDate){
  if(!Array.isArray(stocks)||!stocks.length)return;
  const valid=stocks.map(s=>({date:String(s.as_of||s.history?.[s.history.length-1]?.d||'').slice(0,10),symbol:s.symbol,price:Number(s.price)})).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&/^[A-Z0-9]{1,20}$/.test(x.symbol)&&Number.isFinite(x.price)&&x.price>0);
  if(!valid.length)return;
  const d=await open();try{await new Promise((resolve,reject)=>{const tx=d.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);for(const item of valid)store.put(item);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Price history write failed'))})}finally{d.close()}
 }
 async function all(){const d=await open();try{return await new Promise((resolve,reject)=>{const tx=d.transaction(STORE),r=tx.objectStore(STORE).getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}finally{d.close()}}
 function fromSnapshot(snapshot){
  const db=snapshot.indexedDB.find(x=>x.name===DB),store=db?.stores.find(x=>x.name===STORE);if(!store)return [];
  const read=v=>{if(v===null||typeof v!=='object')return v;if(!Number.isInteger(v.$ref))return null;const n=snapshot.nodes[v.$ref];if(!n||n.type!=='object')return null;const result={};for(const [k,x] of n.entries)result[k]=read(x);return result};
  return store.rows.map(([,value])=>read(value)).filter(p=>p&&typeof p.date==='string'&&typeof p.symbol==='string'&&Number.isFinite(p.price));
 }
 return {record,all,fromSnapshot};
})();
