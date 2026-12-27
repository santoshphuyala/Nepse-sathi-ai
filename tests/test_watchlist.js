const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('static/index.html','utf8');
const code=html.slice(html.indexOf('function watchSymbols()'),html.indexOf('function render(){'));
const state={watchlist:[]}, elements={'#watch-symbol':{value:'nabil'},'#watch-add':{},'#watch-share':{}};
let shared='', renders=0;
const c=vm.createContext({
 get:k=>state[k], put:(k,v)=>state[k]=v,
 $:s=>elements[s], data:[{symbol:'NABIL',signal:'BUY',score:50}],
 T:(e)=>e, sig:s=>s, row:s=>s.symbol,
 navigator:{share:async x=>{shared=x.text}}, render:()=>renders++, alert:()=>{}, prompt:()=>{},
});
c.window=c;
vm.runInContext(code,c);
(async()=>{
 const v={}; c.watchlist(v);
 elements['#watch-add'].onclick();
 assert.equal(state.watchlist.join(','),'NABIL');
 c.watchlist(v);
 await elements['#watch-share'].onclick();
 assert.match(shared,/NABIL/);
 c.toggleWatch('NABIL');
 assert.equal(state.watchlist.length,0);
 c.toggleWatch('FUND1'); // digit symbols must survive the watchlist filter
 assert.equal(state.watchlist.join(','),'FUND1');
 const kept=c.watchSymbols();
 assert.equal(kept.join(','),'FUND1');
 assert.equal(renders,1);
 console.log('Watchlist tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
