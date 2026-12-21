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
const CDN='https://cdn.jsdelivr.net/npm/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js';
let charts=fs.readFileSync(path.join(root,'charts.html'),'utf8');
if(!charts.includes(CDN))throw Error('charts.html chart library URL changed; update prepare.cjs');
charts=charts.split(CDN).join('lightweight-charts.js');
fs.writeFileSync(path.join(target,'charts.html'),charts);
fs.copyFileSync(path.join(__dirname,'lightweight-charts.js'),path.join(target,'lightweight-charts.js'));
