const fs=require('node:fs');
const path=require('node:path');
const target=path.join(__dirname,'app');
fs.mkdirSync(target,{recursive:true});
fs.copyFileSync(path.join(__dirname,'..','nepse-sathi-mobile.html'),path.join(target,'index.html'));
