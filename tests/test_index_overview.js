const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const manifest={availableMonths:['2026-10','2026-11','2026-12']};
const mk=(dates,series)=>({dates,columns:['dateIndex','close'],series});
const months={'2026-10':mk(['2026-10-30'],{NEPSE:[[0,100]]}),'2026-11':mk(['2026-11-30'],{NEPSE:[[0,110]],BANKSUBIND:[[0,200]]}),'2026-12':mk(['2026-12-01','2026-12-02'],{NEPSE:[[0,120],[1,126]],BANKSUBIND:[[0,210],[1,220]],FININD:[[1,300]]})};
(async()=>{for(const file of ['static/index.html','nepse-sathi-mobile.html']){
 const html=fs.readFileSync(file,'utf8'),start=html.indexOf('// Daily index closes'),end=html.indexOf('\nfunction moreTools',start);assert(start>=0&&end>start);
 let fail=false,calls=[],storage={};const ctx={console:{warn(){}},AbortController,setTimeout,clearTimeout,Date,JSON,Number,Math,Object,Array,String,localStorage:{getItem:k=>storage[k]||null,setItem:(k,v)=>storage[k]=v},tab:'other',render(){},ne:false,calendarMode:'ad',calendarFormat:d=>d,T:a=>a,esc:String,fetch:async url=>{calls.push(url);if(fail)throw Error('offline');return {ok:true,json:async()=>url.endsWith('manifest.json')?manifest:months[url.match(/(\d{4}-\d{2})\.json$/)[1]]}}};
 vm.createContext(ctx);vm.runInContext(html.slice(start,end),ctx);await ctx.refreshIndex();let out=ctx.indexOverview();assert.match(out,/126\.00/);assert.match(out,/\+6\.00 \(\+5\.00%\)/);assert.match(out,/2026-12-02/);assert.match(out,/Banking/);assert.match(out,/\+4\.76%/);assert.match(out,/<svg/);assert.equal(calls.length,4);
 fail=true;await ctx.refreshIndex();out=ctx.indexOverview();assert.match(out,/126\.00/);assert.match(out,/Cached; refresh failed/);
 const parsed=ctx.parseIndexMonths([mk(['2026-12-01'],{NEPSE:[[0,null],[0,-1],[3,200],[0,99]]})]);assert.equal(parsed.NEPSE.length,1);assert.equal(parsed.NEPSE[0].value,99);
 }console.log('Index data parsing, chart, sectors, dates and offline fallback passed');})().catch(e=>{console.error(e);process.exitCode=1});
