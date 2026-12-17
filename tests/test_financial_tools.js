const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),{JSDOM}=require('jsdom');
for(const path of ['static/index.html','nepse-sathi-mobile.html']){
 const html=fs.readFileSync(path,'utf8'),start=html.indexOf('// Local-only price rules'),end=html.indexOf('\nfunction moreTools',start);assert(start>=0&&end>start);
 const dom=new JSDOM('<div id="view"></div>',{url:'https://example.test/',runScripts:'outside-only'}),ctx=dom.getInternalVMContext(),w=dom.window;
 vm.runInContext(fs.readFileSync('static/bs-calendar-data.js','utf8'),ctx);vm.runInContext(fs.readFileSync('static/calendar.js','utf8'),ctx);
 let notices=0;function Notification(){notices++}Notification.permission='granted';Notification.requestPermission=async()=> 'granted';w.Notification=Notification;w.confirm=()=>true;w.alert=()=>{};
 vm.runInContext(`const $=s=>document.querySelector(s),T=(a,b)=>a,esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));let ne=false,calendarMode='ad',date='2024-04-14',data=[{symbol:'NABIL',price:520,as_of:'2024-04-14'}]; function render(){document.querySelector('#view').innerHTML='';financialTools(document.querySelector('#view'))}`,ctx);
 vm.runInContext(html.slice(start,end),ctx);vm.runInContext('render()',ctx);
 const $=s=>w.document.querySelector(s),put=(id,v)=>{$(id).value=v};
 put('#alert-symbol','nabil');put('#alert-price','500');$('#alert-add').click();assert.match($('#view').textContent,/NABIL/);assert.equal(notices,1);
 vm.runInContext('notifyPriceAlerts()',ctx);assert.equal(notices,1);assert.equal(JSON.parse(w.localStorage.getItem('nepse_alert_history_v1')).length,1);$('#view [data-alert-toggle="0"]').click();assert.doesNotMatch(vm.runInContext('alertSummary()',ctx),/NABIL/);$('#view [data-alert-rearm="0"]').click();assert.equal(notices,2);assert.equal(JSON.parse(w.localStorage.getItem('nepse_alert_history_v1')).length,2);assert.match(vm.runInContext('alertSummary()',ctx),/2024-04-14/);
 put('#sale-symbol','NABIL');put('#sale-units','10');put('#sale-buy','400');put('#sale-price','500');put('#sale-fees','100');put('#sale-rate','7.5');put('#sale-date','2024-04-13');$('#sale-add').click();
 assert.match($('#view').textContent,/FY 2080\/81 BS/);assert.match($('#view').textContent,/900\.00/);assert.match($('#view').textContent,/67\.50/);
 let sales=JSON.parse(w.localStorage.getItem('nepse_sales_v1'));assert.equal(sales.length,1);
 put('#sale-symbol','NABIL');put('#sale-units','10');put('#sale-buy','400');put('#sale-price','300');put('#sale-fees','0');put('#sale-rate','5');put('#sale-date','2024-04-13');$('#sale-add').click();assert.match($('#view').textContent,/Estimated tax 0\.00/);
 assert.equal(vm.runInContext("validSale({s:'X',date:'2024-02-30',units:1,buy:1,sell:2,fees:0,rate:5})",ctx),null);
 $('#view [data-alert-delete="0"]').click();assert.equal(JSON.parse(w.localStorage.getItem('nepse_price_alerts_v1')).length,0);
 $('#view [data-sale-delete="0"]').click();assert.equal(JSON.parse(w.localStorage.getItem('nepse_sales_v1')).length,1);
 dom.window.close();
}
console.log('Price alerts and fiscal-year tax UI passed in both versions');
