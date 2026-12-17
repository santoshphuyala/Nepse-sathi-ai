// Run with: node tests/test_browser.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({
  console, Date, Promise,
  T: (en) => en,
  get: () => [],
  data: [], ne:false, calendarMode:'ad',
  fetch: async (url) => {
    if (url.includes('dividend/history')) return {ok:true, json:async()=>({symbols:['NABIL'], records:[[0, 10, 0, '', '2025-01-01', '2099-01-05', '2080']]})};
    if (url.includes('notify/disclosures')) return {ok:true, json:async()=>[{symbol:'NABIL', title:'AGM notice', body:'Book Close Date: 01/05/2099', publishedAt:'2025-01-01'}]};
    if (url.includes('notify/exchange_messages')) throw Error('offline');
    return {ok:true, json:async()=>[]};
  },
});
context.window = context;
vm.runInContext(fs.readFileSync('static/bs-calendar-data.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('static/calendar.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('static/extra.js', 'utf8'), context);
(async () => {
  assert.equal(context.calendarBSToAD(2000,1,1), '1943-04-14');
  assert.equal(context.calendarBSToAD(2081,1,1), '2024-04-13');
  assert.equal(context.calendarFormat('2024-04-13', 'bs', true), '२०८१-०१-०१ BS');
  assert.equal(context.calendarBSToAD(2081,2,33), null);
  assert.equal(context.calendarADToBS('1800-01-01'), null);
  assert.equal(context.calendarFormat('1800-01-01', 'bs'), '1800-01-01 AD');
  for(let y=2000;y<=2199;y++) for(let m=1;m<=12;m++) for(const d of [1,context.bsCalLens(y)[m-1]]) {
    const ad=context.calendarBSToAD(y,m,d), bs=context.calendarADToBS(ad);
    assert.deepEqual([bs.y,bs.m,bs.d],[y,m,d]);
  }
  assert.match(context.calendarPicker('from','From','2024-04-13','bs',true), /वैशाख/);
  await vm.runInContext('getEvents()', context);
  assert.equal(vm.runInContext('EV.partial', context), true);
  assert.equal(vm.runInContext('EV.agm.length', context), 1);
  assert.equal(vm.runInContext('fees(10000, .36)', context), 62.5);
  const view = {innerHTML:''};
  context.view = view;
  vm.runInContext("kind='agm'; events(view)", context);
  assert.match(view.innerHTML, /AGM notice/);
  assert.match(view.innerHTML, /🔔/);
  assert.match(view.innerHTML, /incomplete/);
  vm.runInContext("noticeFrom='2025-02-01'; events(view)",context);
  assert.doesNotMatch(view.innerHTML, /AGM notice/);
  vm.runInContext("noticeFrom=''; calendarMode='bs'; events(view)",context);
  assert.match(view.innerHTML, /2081-09-17 BS/);
  console.log('Browser notice and fee tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
