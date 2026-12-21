'use strict';
// Refresh the static/*.js files embedded verbatim inside the standalone
// nepse-sathi-mobile.html, then mirror that page to the root index.html used
// by the Android and desktop wrappers.
//
// Each embed is wrapped in `/* BEGIN sync:<path> */ ... /* END sync:<path> */`
// markers, so this script keeps working even after an embed has drifted away
// from its source file (the case it exists to repair).
//
// Usage:
//   node scripts/sync-standalone.cjs          # rewrite the embeds
//   node scripts/sync-standalone.cjs --check  # exit 1 if a sync is needed
//
// CI enforces the result via tests/test_android_packaging.js (embeds) and
// tests/test_source_sync.js (index.html mirror).
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const EMBEDS = [
  'static/bs-calendar-data.js',
  'static/calendar.js',
  'static/extra.js',
  'static/portfolio-tools.js',
  'static/vendor/exceljs.min.js',
  'static/price-history.js',
  'static/excel-backup.js',
  'static/auto-backup.js',
];
const mobilePath = path.join(root, 'nepse-sathi-mobile.html');
const indexPath = path.join(root, 'index.html');
const check = process.argv.includes('--check');

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let mobile = fs.readFileSync(mobilePath, 'utf8');

for (const rel of EMBEDS) {
  const source = fs.readFileSync(path.join(root, rel), 'utf8').trim();
  const pattern = new RegExp(
    `(\\/\\* BEGIN sync:${escape(rel)} \\*\\/)[\\s\\S]*?(\\/\\* END sync:${escape(rel)} \\*\\/)`,
  );
  const matches = mobile.match(new RegExp(pattern.source, 'g')) || [];
  if (matches.length !== 1) {
    throw new Error(`${rel}: expected exactly one sync marker pair in nepse-sathi-mobile.html, found ${matches.length}`);
  }
  // Function replacement: source files may contain `$&`-style patterns that a
  // string replacement would misinterpret.
  mobile = mobile.replace(pattern, (match, begin, end) => `${begin}\n${source}\n${end}`);
}

const mirrored = fs.readFileSync(indexPath, 'utf8');
const changed = mobile !== fs.readFileSync(mobilePath, 'utf8') || mirrored !== mobile;

if (check) {
  if (changed) {
    console.error('Standalone embeds are out of sync; run: npm run sync:standalone');
    process.exit(1);
  }
  console.log('Standalone embeds and index.html mirror are in sync');
  process.exit(0);
}

if (!changed) {
  console.log('Standalone embeds already in sync');
  process.exit(0);
}
fs.writeFileSync(mobilePath, mobile);
fs.copyFileSync(mobilePath, indexPath);
console.log('Standalone embeds refreshed from static/ and index.html mirrored');
