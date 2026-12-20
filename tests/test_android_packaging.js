const assert=require('node:assert/strict');
const fs=require('node:fs');
const mobile=fs.readFileSync('nepse-sathi-mobile.html','utf8');
const tools=fs.readFileSync('static/portfolio-tools.js','utf8');
assert.ok(mobile.includes(tools.trim()), 'mobile page must contain current portfolio tools');
for(const path of ['static/auto-backup.js','static/price-history.js','static/excel-backup.js','static/extra.js','static/vendor/exceljs.min.js'])assert.ok(mobile.includes(fs.readFileSync(path,'utf8').trim()), `mobile page missing ${path}`);
assert.ok(mobile.includes('window.NepseAndroid.shareWatchlist(text)'), 'Android watchlist sharing missing');
assert.ok(mobile.includes('window.NepseAndroid.saveBackup(JSON.stringify(payload))'), 'Android backup bridge missing');
assert.ok(mobile.includes('window.NepseAndroid.saveExcelBackup(name,toBase64(bytes))'), 'Android Excel bridge missing');
assert.doesNotMatch(mobile, /<script\s+src=/i, 'Android mobile page should be self-contained');
const gradle=fs.readFileSync('android/app/build.gradle','utf8');
assert.match(gradle, /nepse-sathi-mobile\.html/);
assert.match(gradle, /copyMobilePage/);
const manifest=fs.readFileSync('android/app/src/main/AndroidManifest.xml','utf8');
assert.match(manifest, /android.permission.INTERNET/);
assert.match(manifest, /usesCleartextTraffic="false"/);
assert.match(manifest, /android:icon="@mipmap\/ic_launcher"/);
for(const [density,size] of [['mdpi',48],['hdpi',72],['xhdpi',96],['xxhdpi',144],['xxxhdpi',192]]){
  const png=fs.readFileSync(`android/app/src/main/res/mipmap-${density}/ic_launcher.png`);
  assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
}
assert.match(fs.readFileSync('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml','utf8'), /adaptive-icon/);
console.log('Android packaging source checks passed');
