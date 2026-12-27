'use strict';
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const target=path.join(__dirname,'app');
fs.mkdirSync(target,{recursive:true});
let html=fs.readFileSync(path.join(root,'nepse-sathi-mobile.html'),'utf8');
const shim=fs.readFileSync(path.join(__dirname,'tauri-bridge.js'),'utf8');
if(shim.includes('</script'))throw Error('Unsafe inline bridge');
html=html.replace('</head>',`<script>${shim}</script></head>`);
fs.writeFileSync(path.join(target,'index.html'),html);
// The Charts and Technical Analysis tabs embed these pages in same-origin iframes.
fs.copyFileSync(path.join(root,'technical-analysis.html'),path.join(target,'technical-analysis.html'));
// charts.html loads the vendored copy via the server-absolute path
// /lightweight-charts.js; rewrite it to a bundle-relative path for Tauri.
let charts=fs.readFileSync(path.join(root,'charts.html'),'utf8');
const LOCAL_CHART='<script src="/lightweight-charts.js"></script>';
if(!charts.includes(LOCAL_CHART))throw Error('charts.html local chart script tag changed; update prepare.cjs');
if(charts.includes('cdn.jsdelivr.net/npm/lightweight-charts'))throw Error('charts.html must not load Lightweight Charts from a CDN; use the vendored copy');
charts=charts.split(LOCAL_CHART).join('<script src="lightweight-charts.js"></script>');
if(charts.includes('/lightweight-charts.js'))throw Error('charts.html still references the server-absolute chart script');
// Ship the shared BS calendar table next to the page so dates convert fully.
fs.copyFileSync(path.join(root,'static','bs-calendar-data.js'),path.join(target,'bs-calendar-data.js'));
fs.writeFileSync(path.join(target,'charts.html'),charts);
fs.copyFileSync(path.join(__dirname,'lightweight-charts.js'),path.join(target,'lightweight-charts.js'));
