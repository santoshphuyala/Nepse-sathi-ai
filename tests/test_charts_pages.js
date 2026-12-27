// Charts / technical-analysis pages: simulation must be labelled and never
// drive tradeable-looking signals or paper trades. Indicators are exercised
// on deterministic fixtures. No browser or network required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function series(close0) {
  const out = [];
  let t = Date.UTC(2024, 0, 1);
  for (let i = 0; i < 80; i++) {
    const close = close0 + i * 0.5;
    out.push({ time: new Date(t).toISOString().slice(0, 10), open: close - 0.3, high: close + 0.6, low: close - 0.8, close, volume: 1000 + i * 10 });
    t += 864e5;
  }
  return out;
}

function chartContext() {
  const elements = {};
  const el = () => {
    if (!elements._self) elements._self = { style: {}, classList: { add() {}, remove() {}, toggle() {} }, dataset: {}, checked: false, value: '', innerHTML: '', textContent: '', hidden: false };
    return elements._self;
  };
  const ctx = vm.createContext({
    console, Math, Date, JSON, Map, Set, Promise, Array, Object, Number, String, isFinite, parseFloat, parseInt,
    setTimeout: () => 0, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    AbortController, TextEncoder,
    document: {
      querySelector: () => el(),
      querySelectorAll: () => [],
      createElement: () => el(),
      documentElement: { style: {} },
      body: {},
    },
    window: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '#000' }),
    matchMedia: () => ({ addEventListener() {} }),
    LightweightCharts: {
      createChart: () => ({
        priceScale: () => ({ applyOptions() {} }),
        addHistogramSeries: () => ({ priceScale: () => ({ applyOptions() {} }), setData() {} }),
        addCandlestickSeries: () => ({ setData() {}, createPriceLine: () => ({}) }),
        addBarSeries: () => ({ setData() {}, createPriceLine: () => ({}) }),
        addLineSeries: () => ({ setData() {}, createPriceLine: () => ({}) }),
        addAreaSeries: () => ({ setData() {}, createPriceLine: () => ({}) }),
        removeSeries() {}, applyOptions() {},
        timeScale: () => ({ setVisibleLogicalRange() {}, subscribeVisibleLogicalRangeChange() {} }),
        subscribeCrosshairMove() {}, subscribeClick() {},
      }),
    },
    NodeFilter: { SHOW_TEXT: 4 },
    fetch: async () => { throw new Error('offline in tests'); },
    alert() {}, confirm: () => true,
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  return ctx;
}

function extract(path) {
  const html = fs.readFileSync(path, 'utf8');
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, path + ' should contain an inline script');
  return m[1];
}

// --- charts.html ---
{
  const ctx = chartContext();
  const code = extract('static/charts.html');
  let err = null;
  try { vm.runInContext(code, ctx); } catch (e) { err = e; }
  // The page touches many DOM APIs at load; allow failures only after the
  // pure helpers below are defined. Helpers are function declarations hoisted
  // in the script scope, so evaluate the whole script and then continue.
  if (err) console.log('charts load (expected partial in harness):', err.message.split('\n')[0]);
  assert.equal(typeof ctx.calcSignal, 'function', 'calcSignal is defined by the page script');
  const rising = vm.runInContext(`(() => { const d = ${JSON.stringify(series(100))}; return calcSignal(d); })()`, ctx);
  assert.ok(rising && typeof rising.signal === 'string', 'calcSignal returns a signal for 80 rising bars');
  assert.ok(rising.score > 0, 'rising series scores positive');
  const short = vm.runInContext(`calcSignal(${JSON.stringify(series(100).slice(0, 25))})`, ctx);
  assert.equal(short, null, 'fewer than 60 bars -> no signal (matches server analyse() minimum)');
  const sanitized = vm.runInContext(`sanitizeBars([{time:'2024-01-01',open:9,high:10,low:11,close:9.5,volume:1},{time:'2024-01-02',open:10,high:12,low:8,close:11,volume:5},{time:'bad',open:1,high:1,low:1,close:1}])`, ctx);
  assert.equal(sanitized.length, 1, 'sanitizeBars drops invalid bars and keeps the valid one');
  assert.ok(sanitized[0].high >= sanitized[0].close, 'sanitizeBars widens high to cover close');
  const csv = vm.runInContext(`parseCSV('a,b\\n"x,y",2\\n')`, ctx);
  assert.equal(csv[1][0], 'x,y', 'quoted CSV fields survive commas');
  const sim = vm.runInContext(`(() => {
    const banner = document.querySelector('#simwarn');
    const initiallySimulated = !isReal('NABIL');
    const tradeOnSimulated = trade('B', 10);
    updateSimWarn();
    const shownOnSimulated = banner.hidden === false && banner.textContent.includes('Simulated') && banner.textContent.includes('DIFFER');
    PROV['NABIL'] = 'server OHLCV';
    updateSimWarn();
    const hiddenOnReal = banner.hidden === true;
    return { initiallySimulated, tradeOnSimulated, shownOnSimulated, hiddenOnReal };
  })()`, ctx);
  assert.equal(sim.initiallySimulated, true, 'default charts bars are simulated');
  assert.equal(sim.tradeOnSimulated, undefined, 'paper trade refused while simulated data is shown');
  assert.equal(sim.shownOnSimulated, true, 'simulated-data warning banner is visible');
  assert.equal(sim.hiddenOnReal, true, 'banner hides once real bars replace the demo series');
}

// --- technical-analysis.html ---
{
  const ctx = chartContext();
  const code = extract('static/technical-analysis.html');
  let err = null;
  try { vm.runInContext(code, ctx); } catch (e) { err = e; }
  if (err) console.log('ta load (expected partial in harness):', err.message.split('\n')[0]);
  const out = vm.runInContext(`(() => {
    const d = ${JSON.stringify(series(50))};
    return { atr: atrSeries(d, 14)[d.length - 1], rsi: rsi(d.map(x => x.close))[d.length - 1], sma20: sma(d.map(x => x.close), 20)[d.length - 1] };
  })()`, ctx);
  assert.ok(out.atr > 0, 'ATR positive on fixture');
  assert.ok(out.rsi >= 0 && out.rsi <= 100, 'RSI within [0,100]');
  assert.ok(out.sma20 > 0, 'SMA computes');
  const taSim = vm.runInContext(`(() => {
    const banner = document.querySelector('#simwarn');
    sym = 'NABIL'; delete DB['NABIL']; delete SRC['NABIL'];
    analyze();
    const shownOnDemo = banner.hidden === false && banner.textContent.includes('Simulated') && banner.textContent.includes('DIFFER');
    DB['NABIL'] = ${JSON.stringify(series(50))}; SRC['NABIL'] = 'Live OHLCV';
    analyze();
    return { shownOnDemo, hiddenOnReal: banner.hidden === true };
  })()`, ctx);
  assert.equal(taSim.shownOnDemo, true, 'TA simulated-data warning banner is visible on demo bars');
  assert.equal(taSim.hiddenOnReal, true, 'TA banner hides once real bars are loaded');
}

console.log('Charts page tests passed');
