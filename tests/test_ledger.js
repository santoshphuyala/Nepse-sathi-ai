const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),{JSDOM}=require('jsdom');
for(const path of ['static/index.html','nepse-sathi-mobile.html']){
 const html=fs.readFileSync(path,'utf8'),start=html.indexOf('// Separate, explicitly entered ledger'),end=html.indexOf('\nfunction moreTools',start);assert(start>=0&&end>start);
 const dom=new JSDOM('<div id="view"></div>',{url:'https://example.test/',runScripts:'outside-only'}),ctx=dom.getInternalVMContext(),w=dom.window;
 vm.runInContext(fs.readFileSync('static/bs-calendar-data.js','utf8'),ctx);vm.runInContext(fs.readFileSync('static/calendar.js','utf8'),ctx);
 w.confirm=()=>true;w.alert=()=>{};
 vm.runInContext(`const $=s=>document.querySelector(s),T=a=>a,esc=x=>String(x).replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';');let data=[{symbol:'NABIL',price:600,sector:'Bank'}],date='2024-04-15',calendarMode='ad',ne=false,indexSeries={},indexStatus='ready';const storedList=k=>JSON.parse(localStorage.getItem(k)||'[]'),saveList=(k,v)=>(localStorage.setItem(k,JSON.stringify(v)),true);function render(){ledgerView(document.querySelector('#view'))}`,ctx);
 vm.runInContext(html.slice(start,end),ctx);vm.runInContext('render()',ctx);
 const $=s=>w.document.querySelector(s),enter=(id,x)=>$(id).value=x;
 function add(owner,kind,units,price,fees,day){enter('#ledger-owner',owner);enter('#ledger-symbol','NABIL');enter('#ledger-date',day);enter('#ledger-kind',kind);enter('#ledger-units',units);enter('#ledger-price',price);enter('#ledger-fees',fees);$('#ledger-add').click()}
 add('A','buy',10,400,100,'2024-04-13');add('A','bonus',10,0,0,'2024-04-14');add('A','sell',5,600,0,'2024-04-15');add('B','buy',4,200,0,'2024-04-13');add('A','dividend',0,50,0,'2024-04-15');
 assert.equal(JSON.parse(w.localStorage.getItem('nepse_ledger_v1')).length,5);assert.match($('#view').textContent,/Realized gain before tax: 1975\.00/);assert.match($('#view').textContent,/Cash dividends entered: 50\.00/);assert.match($('#view').textContent,/WACC 205\.00/);assert.match($('#view').textContent,/Bank/);
 add('A','sell',100,1,0,'2024-04-15');assert.equal(JSON.parse(w.localStorage.getItem('nepse_ledger_v1')).length,5);
 $('#view [data-ledger-delete="0"]').click();assert.equal(JSON.parse(w.localStorage.getItem('nepse_ledger_v1')).length,4); // bonus still covers sale
 $('#view [data-ledger-delete="0"]').click();assert.equal(JSON.parse(w.localStorage.getItem('nepse_ledger_v1')).length,4); // bonus now needed for sale
 enter('#ledger-filter','B');$('#ledger-filter').dispatchEvent(new w.Event('change'));assert.match($('#view').textContent,/B · NABIL/);assert.doesNotMatch($('#view').textContent,/A · NABIL/);
 dom.window.close();
}
console.log('Ledger replay, owner filters, cost basis and deletion safeguards passed');
