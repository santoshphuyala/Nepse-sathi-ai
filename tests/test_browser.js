// Run with: node tests/test_browser.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({
  console, Date, Promise,
  T: (en) => en,
  get: () => [],
  data: [],
  fetch: async (url) => {
    if (url.includes('dividend/history')) return {ok:true, json:async()=>({symbols:['NABIL'], records:[[0, 10, 0, '', '2025-01-01', '2099-01-05', '2080']]})};
    if (url.includes('notify/disclosures')) return {ok:true, json:async()=>[{symbol:'NABIL', title:'AGM notice', body:'Book Close Date: 01/05/2099', publishedAt:'2025-01-01'}]};
    if (url.includes('notify/exchange_messages')) throw Error('offline');
    return {ok:true, json:async()=>[]};
  },
});
vm.runInContext(fs.readFileSync('static/extra.js', 'utf8'), context);
(async () => {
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
  console.log('Browser notice and fee tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
