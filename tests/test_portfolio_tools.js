const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const state={port:[{s:'NABIL',q:4,p:500},{s:'EBL',q:3,p:200}],paper:{cash:50,hold:[],log:[]},watchlist:['NABIL']};
const ctx=vm.createContext({
 console,URL,Blob,setTimeout,Date,Number,Map,JSON,Array,String,
 get:k=>state[k]||[],put:(k,v)=>state[k]=v,T:e=>e,confirm:()=>true,ne:false,calendarMode:'ad',
 watchSymbols:()=>state.watchlist,acct:()=>state.paper,localStorage:{setItem(){}},validAlert:x=>x&&x.s==='NABIL',validSale:x=>x&&x.s==='NABIL',ledgerReplay:()=>[],window:{NepseAndroid:{saveBackup:x=>state.exported=JSON.parse(x)}},
 fetch:async()=>{const payload=[{symbol:'NABIL',reports:[{fy:'2080',quarter:'First',eps:10},{fy:'2081',quarter:'Second',eps:20}]}];return {ok:true,headers:{get:()=>null},text:async()=>JSON.stringify(payload),json:async()=>payload}}, AbortController,TextEncoder,clearTimeout,FEED:'https://example.invalid/'
});
vm.runInContext(fs.readFileSync('static/portfolio-tools.js','utf8'),ctx);
(async()=>{
 assert.equal(ctx.importCSV('Scrip,Current Balance\nNABIL,"1,200"\nSCB,25\n'),2);
 assert.equal(state.port.find(h=>h.s==='NABIL').q,1200);
 assert.equal(state.port.find(h=>h.s==='NABIL').p,500);
 assert.equal(state.port.find(h=>h.s==='EBL').q,3);
 assert.equal(ctx.importCSV('Scrip,WACC Calculated Quantity,WACC Rate\nNABIL,40,600\n'),1);
 assert.equal(state.port.find(h=>h.s==='NABIL').p,600);
 assert.throws(()=>ctx.importCSV('Nope,Value\nx,1'),/columns/);
 assert.equal((await ctx.fundamentals('NABIL')).eps,20);
 assert.equal(await ctx.fundamentals('MISSING'),null);
 const old=JSON.stringify({app:'nepse-sathi',port:[{s:'SCB',q:5,p:0}],paper:{cash:42,hold:[],log:['old']}});
 await ctx.restore(old);
 assert.equal(state.port[0].s,'SCB');assert.equal(state.paper.cash,42);assert.equal(state.watchlist[0],'NABIL');
 state.nepse_price_alerts_v1=[{s:'NABIL'}];state.nepse_sales_v1=[{s:'NABIL'}];await ctx.backup();assert.equal(state.exported.priceAlerts.length,1);assert.equal(state.exported.sales.length,1);
 state.nepse_price_alerts_v1=[];state.nepse_sales_v1=[];await ctx.restore(JSON.stringify(state.exported));assert.equal(state.nepse_sales_v1.length,1);assert.equal(state.nepse_price_alerts_v1.length,1);
 await assert.rejects(ctx.restore(JSON.stringify({...state.exported,sales:[{s:'BAD'}]})),/invalid alert or sale/i);
 await assert.rejects(ctx.restore('{"app":"nepse-sathi"}'),/Invalid/);
 console.log('Portfolio import, backup compatibility and fundamentals tests passed');
})().catch(e=>{console.error(e);process.exitCode=1});
