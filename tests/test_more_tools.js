const fs=require('fs'),vm=require('vm'),assert=require('assert');
for(const file of ['static/index.html','nepse-sathi-mobile.html']){
 const html=fs.readFileSync(file,'utf8'),start=html.indexOf('function moreTools(v){'),end=html.indexOf('\nfunction render(){',start);
 assert(start>=0&&end>start);const elements={'#wacc-lines':{value:''},'#wacc-result':{},'#wacc-calc':{}};
 const ctx={data:[{sector:'Bank',change:2,score:40,signal:'BUY'},{sector:'Bank',change:-1,score:0,signal:'HOLD'}],date:'2026-11-11',AI_BRIEF_AVAILABLE:true,T:(a)=>a,esc:s=>s,sectorName:s=>s,financialTools:()=>{},installBacktest:()=>{},$:s=>elements[s]};
 vm.createContext(ctx);vm.runInContext(html.slice(start,end),ctx);const view={insertAdjacentHTML(){},querySelectorAll(){return []}};ctx.moreTools(view);
 assert.match(view.innerHTML,/0\.50%/);assert.match(view.innerHTML,/Average score 20\.0/);assert.match(view.innerHTML,/https:\/\/nepalstock\.com\.np\//);assert.match(view.innerHTML,/https:\/\/www\.sebon\.gov\.np\//);assert.match(view.innerHTML,/third-party data feed/);assert.match(view.innerHTML,/Official market & investor resources/);
 elements['#wacc-lines'].value='100 200\n50 0';elements['#wacc-calc'].onclick();assert.match(elements['#wacc-result'].textContent,/133\.33/);
 elements['#wacc-lines'].value='100 200 50';elements['#wacc-calc'].onclick();assert.match(elements['#wacc-result'].textContent,/200\.50/);
 elements['#wacc-lines'].value='100 -1';elements['#wacc-calc'].onclick();assert.match(elements['#wacc-result'].textContent,/Check each line/);
}
console.log('More tools calculations passed for both app versions');
