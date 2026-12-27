// FEATURE-IDEAS implementation: pure helpers (market pulse, tax planner,
// SIP, corporate-action parsing, T+2), dashboard pulse/screener/alerts/
// portfolio-health/SIP/ledger-planner UI flows, and charts pivot/adjust math.
const assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm'), { JSDOM } = require('jsdom'), { indexedDB } = require('fake-indexeddb');

// ---------- Part 1: pure helpers from static/extra.js ----------
{
  const ctx = vm.createContext({ console, T: (en) => en, get: () => [], setTimeout, clearTimeout });
  const src = fs.readFileSync('static/extra.js', 'utf8');
  vm.runInContext(src + '\n;globalThis.__x={marketPulse,taxPlan,sipSimulate,parseCorporateAction,addTradingDays};', ctx);
  const { marketPulse, taxPlan, sipSimulate, parseCorporateAction, addTradingDays } = ctx.__x;

  // T+2 over a Fri->Mon weekend (NEPSE trades Sun-Thu)
  assert.equal(addTradingDays('2025-01-03', 2), '2025-01-06'); // Fri +2 = Mon (Sun counts)
  assert.equal(addTradingDays('2025-01-02', 2), '2025-01-06'); // Thu +2 = Mon
  assert.equal(addTradingDays('2025-01-02', 2, ['2025-01-06']), '2025-01-07'); // holiday skipped

  const pulse = marketPulse([
    { symbol: 'AAA', change: 10, circuit_streak: 2, amount: 5e6, turnover20: 4e6, gap_pct: 3 },
    { symbol: 'BBB', change: -5, circuit_streak: -1, amount: 1e6, turnover20: 2e6, gap_pct: -2.5 },
    { symbol: 'CCC', change: 0, circuit_streak: 0, amount: 2e6, turnover20: 2e6, gap_pct: 0.5 },
  ]);
  assert.equal(pulse.advancers, 1); assert.equal(pulse.decliners, 1); assert.equal(pulse.unchanged, 1);
  assert.equal(pulse.circuitsUp, 1); assert.equal(pulse.circuitsDown, 1);
  assert.equal(pulse.topTurnover[0].symbol, 'AAA');
  assert.equal(pulse.gapUps[0].symbol, 'AAA'); assert.equal(pulse.gapDowns[0].symbol, 'BBB');
  assert.ok(Math.abs(pulse.turnoverVs20 - 1) < 1e-9);

  const ca = parseCorporateAction('The company declared 15% bonus shares and 5% cash dividend. Book closure on 2025-02-01 for the AGM.');
  assert.equal(ca.bonus, 15); assert.equal(ca.bookclose, '2025-02-01');
  assert.equal(ca.cash, 5);

  const fy = d => (d < '2025-04-01' ? '2080/81' : '2081/82');
  const tp = taxPlan([
    { owner: 'Me', symbol: 'AAA', kind: 'buy', date: '2024-01-10', units: 100, price: 100, fees: 0 },
    { owner: 'Me', symbol: 'AAA', kind: 'sell', date: '2025-06-01', units: 100, price: 150, fees: 0 },
    { owner: 'Me', symbol: 'BBB', kind: 'buy', date: '2025-05-01', units: 10, price: 200, fees: 0 },
    { owner: 'Me', symbol: 'BBB', kind: 'sell', date: '2025-06-01', units: 10, price: 300, fees: 0 },
  ], fy);
  assert.equal(tp['2081/82'].gain, 5000 + 1000);
  assert.equal(tp['2081/82'].tax, Math.round(5000 * 0.05 + 1000 * 0.075)); // long-term 5%, short-term 7.5%
  assert.equal(tp['2081/82'].exempt, false);

  const flat = sipSimulate(new Array(300).fill(100), 1000, 12);
  assert.equal(flat.invested, 12000); assert.equal(flat.value, 12000); assert.equal(flat.gain, 0);
  const rising = sipSimulate(Array.from({ length: 300 }, (_, i) => 100 + i), 1000, 12);
  assert.equal(rising.months, 12); assert.ok(rising.value > rising.invested);
  assert.equal(sipSimulate([100], 1000, 12), null);
  console.log('pure helpers passed');
}

// ---------- Part 2: charts pivot / adjustment math ----------
{
  const html = fs.readFileSync('charts.html', 'utf8');
  assert.match(html, /data-i="piv"/); assert.match(html, /data-i="adj"/); assert.match(html, /id="cmp-go"/);
  assert.match(fs.readFileSync('technical-analysis.html', 'utf8'), /id="adj"/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const ser = () => ({ setData() {}, createPriceLine() { return {}; }, remove() {}, priceScale: () => ({ applyOptions() {} }) });
  const chartBase = { addLineSeries: ser, addBarSeries: ser, addCandlestickSeries: ser, addAreaSeries: ser, addHistogramSeries: ser, priceScale: () => ({ applyOptions() {} }), timeScale: () => ({ subscribeVisibleLogicalRangeChange() {}, setVisibleLogicalRange() {} }), removeSeries() {} };
  const chart = () => new Proxy(chartBase, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const el = { style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, checked: false, value: '', innerHTML: '', textContent: '', hidden: false, addEventListener() {}, appendChild() {}, querySelector: () => el, querySelectorAll: () => [] };
  const ctx = vm.createContext({
    console, Math, Date, JSON, Map, Set, Promise, Array, Object, Number, String, isFinite, isNaN, parseFloat, parseInt,
    setTimeout: () => 0, clearTimeout, setInterval: () => 0, clearInterval() {},
    AbortController, TextEncoder, TextDecoder,
    document: { querySelector: () => el, querySelectorAll: () => [], createElement: () => el, getElementById: () => el, createTreeWalker: () => ({ nextNode: () => null }), documentElement: { style: {} }, body: el },
    NodeFilter: { SHOW_TEXT: 4 },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '#000' }),
    matchMedia: () => ({ addEventListener() {} }),
    LightweightCharts: { createChart: chart },
    fetch: async () => { throw new Error('offline'); },
    URL, location: { href: 'https://example.test/' },
  });
  ctx.window = ctx;
  vm.runInContext(script + '\n;globalThis.__x={calcPivots,adjustBars};', ctx);
  const { calcPivots, adjustBars } = ctx.__x;
  const pv = calcPivots({ high: 120, low: 100, close: 110 });
  assert.equal(pv.p, 110); assert.equal(pv.r1, 120); assert.equal(pv.r2, 130); assert.equal(pv.s1, 100); assert.equal(pv.s2, 90);
  const adj = adjustBars([
    { time: '2025-01-01', open: 99, high: 101, low: 98, close: 100, volume: 1000 },
    { time: '2025-01-02', open: 100, high: 102, low: 99, close: 101, volume: 1000 },
    { time: '2025-01-05', open: 50.5, high: 52, low: 50, close: 51, volume: 2000 },
  ]);
  assert.equal(adj[0].close, 50); assert.equal(adj[1].close, 50.5); assert.equal(adj[2].close, 51);
  assert.equal(adj[0].volume, 2000);
  console.log('charts pivot/adjust math passed');
}

// ---------- Part 3: dashboard UI flows in both builds ----------
const paths = { '/bs-calendar-data.js': 'static/bs-calendar-data.js', '/calendar.js': 'static/calendar.js', '/extra.js': 'static/extra.js', '/portfolio-tools.js': 'static/portfolio-tools.js', '/exceljs.min.js': 'static/vendor/exceljs.min.js', '/price-history.js': 'static/price-history.js', '/excel-backup.js': 'static/excel-backup.js', '/auto-backup.js': 'static/auto-backup.js' };
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await new Promise(r => setTimeout(r, 25)); } return fn(); };

(async () => {
  const dates = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2024, 0, 1) + i * 864e5).toISOString().slice(0, 10));
  const hist = dates.map((d, i) => ({ d, c: 100 + i, s: 120 + i, l: 90 + i }));
  const stocks = [
    { history: hist, symbol: 'AAA', sector: 'Bank', as_of: dates.at(-1), price: 150, change: 10, signal: 'BUY', score: 80, rsi: 60, stop: 140, target: 170, why: [], circuit_streak: 2, amount: 5e6, turnover20: 4e6, gap_pct: 3, vol_ratio: 2.5, ma50: 140, high52: 155, low52: 100, weekly_trend: 'up' },
    { history: hist, symbol: 'BBB', sector: 'Hydro', as_of: dates.at(-1), price: 90, change: -5, signal: 'SELL', score: 20, rsi: 30, stop: 95, target: 80, why: [], circuit_streak: -1, amount: 1e6, turnover20: 2e6, gap_pct: -2.5, vol_ratio: 0.8, ma50: 95, high52: 140, low52: 85, weekly_trend: 'down' },
  ];
  for (const path of ['static/index.html', 'nepse-sathi-mobile.html']) {
    const dom = new JSDOM(fs.readFileSync(path, 'utf8'), { runScripts: 'outside-only', url: 'https://example.test/', pretendToBeVisual: true }), w = dom.window, ctx = dom.getInternalVMContext();
    w.sessionStorage.setItem('nepse_token', 'test-token');
    Object.defineProperty(w, 'indexedDB', { value: indexedDB });
    w.localStorage.setItem('nepse_index_cache_v1', JSON.stringify({ NEPSE: dates.map((d, i) => ({ d, value: 2000 + i })) }));
    w.localStorage.setItem('cache_unadjusted_v1', JSON.stringify({ date: dates.at(-1), stocks })); // standalone (mobile) CACHE seed
    const resp = payload => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload, text: async () => JSON.stringify(payload) });
    w.fetch = async url => {
      const u = String(url);
      if (u.includes('/api/market')) return resp({ date: dates.at(-1), stocks });
      if (u.includes('/api/stock/')) return resp({ symbol: 'AAA', price: 399, signal: 'BUY', stop: 1, target: 2, why: [], history: hist });
      return resp({ date: null, stocks: [] });
    };
    w.alert = () => {}; w.confirm = () => true; w.scrollTo = () => {}; w.setInterval = () => 1; w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder; w.console.warn = () => {};
    for (const script of w.document.querySelectorAll('script')) { const source = script.src ? fs.readFileSync(paths[new URL(script.src).pathname], 'utf8') : script.textContent; vm.runInContext(source, ctx); }
    const $ = s => w.document.querySelector(s);
    assert.ok(await until(() => $('#view').textContent.includes('Market pulse')), path + ': market pulse renders');
    assert.match($('#view').textContent, /Circuit locks/);
    assert.match($('#view').textContent, /Screener/);

    // Bell button creates a price alert (below for circuit-up stock)
    const bell = $('[data-alert-set^="AAA:"]');
    assert.ok(bell, path + ': alert bell for AAA');
    bell.click();
    const alerts = JSON.parse(w.localStorage.getItem('nepse_price_alerts_v1') || '[]');
    assert.ok(alerts.some(a => a.s === 'AAA' && a.direction === 'below' && a.price === 147), path + ': alert stored ' + JSON.stringify(alerts));

    // Portfolio health
    w.localStorage.setItem('port', JSON.stringify([{ s: 'AAA', q: 10, p: 100 }]));
    const portBtn = [...w.document.querySelectorAll('[data-t]')].find(b => b.dataset.t === 'port' || /Portfolio/.test(b.textContent));
    assert.ok(portBtn, path + ': portfolio tab');
    portBtn.click();
    assert.ok(await until(() => $('#view').textContent.includes('Portfolio health')), path + ': portfolio health renders');

    // SIP simulator (with goal tracker line)
    $('[data-t="more"]').click();
    assert.ok(await until(() => $('#sip-run')), path + ': SIP section renders');
    // A pending async re-render (notice-feed preload) can replace the More view
    // shortly after opening it; wait until the SIP button identity is stable.
    { let stable = null, quiet = 0; const t0 = Date.now(); while (Date.now() - t0 < 5000 && quiet < 8) { const b = $('#sip-run'); if (b && b === stable) quiet++; else { stable = b; quiet = 0; } await new Promise(r => setTimeout(r, 60)); } }
    $('#sip-symbol').value = 'AAA'; $('#sip-monthly').value = '1000'; $('#sip-months').value = '12'; $('#sip-goal').value = '20000';
    $('#sip-run').click();
    assert.ok(await until(() => $('#sip-out').textContent.includes('Invested')), path + ': SIP result renders');
    assert.match($('#sip-out').textContent, /Goal tracker/);

    // Ledger BS tax-year planner
    w.localStorage.setItem('nepse_ledger_v1', JSON.stringify([
      { owner: 'Me', symbol: 'AAA', kind: 'buy', date: '2024-01-10', units: 100, price: 100, fees: 0 },
      { owner: 'Me', symbol: 'AAA', kind: 'sell', date: '2025-06-01', units: 100, price: 150, fees: 0 },
    ]));
    const ledBtn = [...w.document.querySelectorAll('[data-t]')].find(b => b.dataset.t === 'ledger');
    assert.ok(ledBtn, path + ': ledger tab');
    ledBtn.click();
    assert.ok(await until(() => $('#view').textContent.includes('tax planner')), path + ': tax planner renders');
    assert.match($('#view').textContent, /5,000/);

    // Relative-strength line in the stock dialog (canvas may be unavailable in jsdom; innerHTML is set first)
    try { await vm.runInContext("open_('AAA')", ctx); } catch (e) { /* canvas/showModal unsupported in jsdom */ }
    assert.match(w.document.querySelector('dialog').innerHTML, /Relative strength/);
    assert.match(w.document.querySelector('dialog').innerHTML, /dlg-fund/);
    dom.window.close();
    console.log(path + ': feature UI flows passed');
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
