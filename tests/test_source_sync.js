const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
for (const [canonical, copies] of [
  ['nepse-sathi-mobile.html', ['index.html']],
  ['static/charts.html', ['charts.html', 'nepse-sathi-charts-all-in-one.html']],
  ['static/technical-analysis.html', ['technical-analysis.html']],
]) {
  for (const copy of copies) assert.equal(hash(copy), hash(canonical), `${copy} is out of sync with ${canonical}`);
}
console.log('Standalone and served HTML copies are in sync');
