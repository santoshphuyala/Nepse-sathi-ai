'use strict';
const fs=require('node:fs');
const path=require('node:path');
const target=path.join(__dirname,'app');
fs.mkdirSync(target,{recursive:true});
let html=fs.readFileSync(path.join(__dirname,'..','nepse-sathi-mobile.html'),'utf8');
const shim=fs.readFileSync(path.join(__dirname,'tauri-bridge.js'),'utf8');
if(shim.includes('</script'))throw Error('Unsafe inline bridge');
html=html.replace('</head>',`<script>${shim}</script></head>`);
fs.writeFileSync(path.join(target,'index.html'),html);
for(const file of ['charts.html','technical-analysis.html']){
 const source=path.join(__dirname,'..',file);
 if(!fs.existsSync(source))throw Error(`Missing bundled desktop page: ${file}`);
 fs.copyFileSync(source,path.join(target,file));
}
