const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
for(const path of ['static/index.html','nepse-sathi-mobile.html']){
 const s=fs.readFileSync(path,'utf8'),a=s.indexOf('// Illustrative single-symbol'),b=s.indexOf('\nfunction moreTools',a),ctx=vm.createContext({Number,Array,Set,Error});assert(a>=0&&b>a);vm.runInContext(s.slice(a,b),ctx);
 const hist=Array.from({length:50},(_,i)=>({d:new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10),c:100+i}));
 const out=ctx.movingAverageBacktest(hist,0.01);assert.equal(out.trades,1);assert.equal(out.start,'2024-01-21');assert.ok(Math.abs(out.returnPct-((149/120)*.99*.99-1)*100)<1e-9);assert.ok(Math.abs(out.holdPct-out.returnPct)<1e-9);
 const tsOut=ctx.movingAverageBacktest(hist.map(x=>({...x,d:x.d+' 00:00:00'})),0.01);assert.equal(tsOut.start,'2024-01-21');assert.equal(tsOut.trades,1);
 assert.throws(()=>ctx.movingAverageBacktest(hist.slice(0,30),0),/history/i);assert.throws(()=>ctx.movingAverageBacktest(hist,0.5),/inputs/i);assert.throws(()=>ctx.movingAverageBacktest([...hist,hist[0]],0),/history/i);
}
console.log('Backtest cost calculation, warmup and invalid history passed');
