const FEED='https://raw.githubusercontent.com/Shubhamnpk/yonepse/main/data/';
let EV=null,kind='div', noticeFrom='', noticeTo='';
const esc=x=>String(x??'').replace(/[&<>"]/g,c=>'&#'+c.charCodeAt(0)+';');
const rs=x=>'रु '+Math.round(x).toLocaleString('en-IN');
async function getEvents(){
 const j=f=>fetch(FEED+f+'.json').then(r=>{if(!r.ok)throw 0;return r.json()});
 const results=await Promise.allSettled(['dividend/history','notify/disclosures','notify/exchange_messages','ipo/upcoming','ipo/old'].map(j));
 if(results.every(x=>x.status==='rejected'))throw Error('All notice feeds failed');
 const [dv,dis,msg,up,old]=results.map((x,i)=>x.status==='fulfilled'?x.value:(i===0?{records:[],symbols:[]}:[]));
 const partial=results.some(x=>x.status==='rejected');
 const note=x=>({s:x.symbol,t:x.title,b:x.body||'',d:(x.publishedAt||'').slice(0,10)}),all=[...dis,...msg].map(note).sort((a,b)=>b.d.localeCompare(a.d));
 const ipo=x=>({s:'',t:x.company||'',b:x.full_text||'',d:x.announcement_date||''});
 EV={partial,div:dv.records.map(r=>({s:dv.symbols[r[0]],t:`${T('Bonus','बोनस')} ${r[1]||0}% · ${T('Cash','नगद')} ${r[2]||0}%`,b:`FY ${r[6]} · ${T('Book close','बुक क्लोज')}: ${r[5]||'—'}`,d:r[4]||''})).sort((a,b)=>b.d.localeCompare(a.d)),
  agm:all.filter(x=>/\b(AGM|SGM)\b|General Meeting/i.test(x.t)&&!/minute/i.test(x.t)),
  right:all.filter(x=>/right share/i.test(x.t+x.b)),
  ipo:[...up.map(ipo),...old.map(ipo)]}}
function events(v){
 if(!EV){v.innerHTML=`<p>${T('Loading notices…','सूचना ल्याउँदै…')}</p>`;getEvents().then(render).catch(()=>v.innerHTML=`<p>${T('Could not load notices. Check internet and reopen this tab.','सूचना ल्याउन सकिएन।')}</p>`);return}
 const mine=[...get('port'),...get('paper').hold||[]].map(h=>h.s),today=new Date().toISOString().slice(0,10);
 const list=EV[kind].filter(x=>(!noticeFrom||x.d>=noticeFrom)&&(!noticeTo||x.d<=noticeTo)).slice().sort((a,b)=>mine.includes(b.s)-mine.includes(a.s)).slice(0,40);
 v.innerHTML=`${EV.partial?`<p>${T('Some notice feeds are unavailable; results are incomplete.','केही सूचना स्रोत उपलब्ध छैनन्।')}</p>`:''}<div class="chips">${[['div','Dividend & bonus','लाभांश/बोनस'],['agm','AGM/SGM','साधारण सभा'],['right','Right share','हकप्रद'],['ipo','IPO','आईपीओ']].map(k=>`<button data-k="${k[0]}" class="${kind==k[0]?'on':''}">${T(k[1],k[2])}</button>`).join('')}</div><div class="date-filters">${calendarPicker("from",T("From","देखि"),noticeFrom,calendarMode,ne)}${calendarPicker("to",T("To","सम्म"),noticeTo,calendarMode,ne)}</div><div class="box">${list.map(x=>{
  const bc=x.b.match(/Book Clos\w* Date:\s*(\d+)\/(\d+)\/(\d{4})/i),iso=bc?`${bc[3]}-${bc[1].padStart(2,0)}-${bc[2].padStart(2,0)}`:(x.b.match(/(?:Book close|बुक क्लोज): (\d{4}-\d\d-\d\d)/)||[])[1];
  return `<div class="row" ${data.some(s=>s.symbol==x.s)?`data-s="${esc(x.s)}"`:''}><div><b>${esc(x.s)} ${mine.includes(x.s)?'⭐':''} ${iso>=today?'🔔':''}</b><div>${esc(x.t)}</div><small>${esc(calendarFormat(x.d,calendarMode,ne))} · ${esc(noticeBody(x.b).slice(0,220))}</small></div></div>`}).join('')||`<p>${T('No notices found','सूचना छैन')}</p>`}</div><p><small>⭐ ${T('you hold it','तपाईंसँग छ')} · 🔔 ${T('book close is coming','बुक क्लोज आउँदै')}. ${T('Confirm on NEPSE before acting.','निर्णय अघि नेप्सेमा पुष्टि गर्नुहोस्।')}</small></p>`}
function noticeBody(body){return String(body||'').replace(/\b(\d{4}-\d{2}-\d{2})\b/g,x=>calendarFormat(x,calendarMode,ne)).replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,(_,m,d,y)=>calendarFormat(`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`,calendarMode,ne))}
function acct(){const a=get('paper');return a.hold?a:{cash:1000000,hold:[],log:[]}}
function sewaCommissionRate(amt){if(amt<=0)return 0;if(amt<=50000)return .36;if(amt<=500000)return .33;if(amt<=2000000)return .31;if(amt<=100000000)return .27;return .24}
function naasaCommission(amt){if(amt<=0)return 0;if(amt<=2500)return 10;const rate=amt<=50000?.36:amt<=500000?.33:amt<=2000000?.31:amt<100000000?.27:.24;return Math.max(10,amt*rate/100)}
function brokerageCharge(amt,broker='sewa54',customRate=.36){if(!Number.isFinite(amt)||amt<=0)return 0;if(broker==='naasa58')return naasaCommission(amt);if(broker==='custom')return amt*customRate/100;return amt*sewaCommissionRate(amt)/100}
function fees(amt,broker='sewa54',customRate=.36){return brokerageCharge(amt,broker,customRate)+amt*.00015+25}
function paper(v){
 const a=acct(),val=a.hold.reduce((t,h)=>t+h.q*(data.find(s=>s.symbol==h.s)?.price??h.p),0);
 const f=(id,l,val)=>`<label><small>${l}</small><input id="${id}" value="${val}" inputmode="decimal"></label>`;
 v.innerHTML=`<div class="stats"><div><b>${rs(a.cash)}</b><small>${T('Virtual cash','नक्कली नगद')}</small></div><div><b>${rs(val)}</b><small>${T('Holdings','सेयर')}</small></div><div><b class="${a.cash+val<1e6?'dn':'up'}">${rs(a.cash+val-1e6)}</b><small>${T('Gain/loss','नाफा/घाटा')}</small></div></div>
 <div class="form">${f('sy',T('Symbol','सिम्बोल'),'NABIL')}${f('qt',T('Units','कित्ता'),100)}<label><small>${T('Broker commission schedule','ब्रोकर कमिसन तालिका')}</small><select id="broker-mode"><option value="sewa54">${T('Sewa Securities #54 · published bands','Sewa Securities #54 · प्रकाशित दर')}</option><option value="naasa58">${T('Naasa Securities #58 · published bands','Naasa Securities #58 · प्रकाशित दर')}</option><option value="custom">${T('Custom rate','आफूले राख्ने दर')}</option></select></label><div id="custom-broker-field" hidden>${f('br',T('Custom brokerage %','आफूले राख्ने ब्रोकर %'),.36)}</div>${f('cg',T('Gains tax %','लाभकर %'),7.5)}${f('bo',T('Bonus %','बोनस %'),0)}${f('rt',T('Right %','हकप्रद %'),0)}${f('dv',T('Cash dividend %','नगद लाभांश %'),0)}${f('ex',T('My exit price','बेच्ने मूल्य'),'')}</div><p><small>${T('Each published rate applies to the full transaction amount (not progressively). Naasa has a NPR 10 minimum brokerage. SEBON 0.015% is added, plus the app’s Rs 25 flat DP estimate per transaction. Other applicable charges/taxes are excluded. Verify current rates with your broker.','प्रकाशित दर पूरा कारोबार रकममा लागू हुन्छ, तहगत रूपमा होइन। Naasa को न्यूनतम ब्रोकर कमिसन रु १० हो। SEBON ०.०१५% र कारोबारअनुसार एपको अनुमानित रु २५ DP शुल्क थपिन्छ। अन्य लागू शुल्क/कर समावेश छैन। हालको दर ब्रोकरसँग पुष्टि गर्नुहोस्।')}<br><a href="https://sewasecurities.com.np/" target="_blank" rel="noopener">Sewa #54 ${T('schedule source','दर स्रोत')} ↗</a> · <a href="https://www.naasasecurities.com.np/pricing/1" target="_blank" rel="noopener">Naasa #58 ${T('pricing source','मूल्य स्रोत')} ↗</a></small></p>
 <p class="bar"><button id="wi" class="on">${T('Run what-if','विश्लेषण')}</button><button id="pb">${T('Paper buy','किन्ने')}</button><button id="pso">${T('Paper sell','बेच्ने')}</button><button id="rst">${T('Reset','रिसेट')}</button></p><div id="out"></div>
 <div class="box">${a.hold.map(h=>`<div class="row"><b>${h.s}</b><span>${h.q} @ ${h.p.toFixed(1)}</span></div>`).join('')||`<p><small>${T('No paper holdings yet','अभ्यास सेयर छैन')}</small></p>`}${a.log.slice(-8).reverse().map(x=>`<div><small>${esc(x.replace(/^\d{4}-\d{2}-\d{2}/,d=>calendarFormat(d,calendarMode,ne)))}</small></div>`).join('')}</div>`;
 const n=id=>Math.max(0,+$('#'+id).value||0),sym=()=>$('#sy').value.trim().toUpperCase(),charge=amt=>fees(amt,$('#broker-mode').value,n('br')),pick=()=>{const s=data.find(x=>x.symbol==sym()),q=Math.floor(n('qt'));if(!s||!q){alert(T('Enter a valid symbol and units. Sync prices first.','सही सिम्बोल र कित्ता भर्नुहोस्।'));return}return[s,q]};
 $('#broker-mode').onchange=()=>{$('#custom-broker-field').hidden=$('#broker-mode').value!=='custom'};
 $('#wi').onclick=async()=>{const p=pick();if(!p)return;let[s,q]=p;try{s=await api('/api/stock/'+encodeURIComponent(s.symbol))}catch(e){alert(T('Could not load price history.','मूल्य इतिहास ल्याउन सकिएन।'));return}const b=n('bo')/100,r=n('rt')/100,buy=q*s.price,cost=buy+charge(buy,'buy'),units=q*(1+b+r),extra=q*r*100,adj=(s.price+r*100)/(1+b+r),div=q*n('dv')*.95-q*b*100*.05;
  const line=(l,px)=>{const sale=units*px,net=sale-charge(sale,'sell'),gain=net-cost-extra,final=gain-Math.max(gain,0)*n('cg')/100+div;return `<div class="row"><div>${l}<br><small>@ ${px.toFixed(1)}</small></div><b class="${final<0?'dn':'up'}">${rs(final)} (${(final/(cost+extra)*100).toFixed(1)}%)</b></div>`};
  const old=s.history||[],past=[20,60].filter(d=>old.length>d).map(d=>`<div class="row"><div>${T(`If bought ${d} trading days ago`,`${d} कारोबार दिन अघि किनेको भए`)}</div><b>${((s.price/old.at(-1-d).c-1)*100).toFixed(1)}%</b></div>`).join('');
  $('#out').innerHTML=`<div class="box"><p><small>${T('Invest','लगानी')} ${rs(cost+extra)} · ${units.toFixed(0)} ${T('units','कित्ता')} · ${T('adjusted price','समायोजित मूल्य')} ${adj.toFixed(1)}</small></p>${[-20,-10,-5,0,5,10,20].map(c=>line(`${c>0?'+':''}${c}%`,adj*(1+c/100))).join('')}${line(T('Stop-loss','घाटा सीमा'),s.stop*adj/s.price)}${line(T('Target','लक्ष्य'),s.target*adj/s.price)}${n('ex')?line(T('My exit','मेरो मूल्य'),n('ex')):''}${past}</div>`};
 const trade=side=>{const p=pick();if(!p)return;const[s,q]=p,amt=q*s.price,fee=charge(amt,side==='SELL'?'sell':'buy');let h=a.hold.find(x=>x.s==s.symbol);
  if(side=='BUY'){if(amt+fee>a.cash)return alert(T('Not enough virtual cash','नगद पुगेन'));a.cash-=amt+fee;if(!h)a.hold.push(h={s:s.symbol,q:0,p:0});h.p=(h.p*h.q+amt+fee)/(h.q+q);h.q+=q}
  else{if(!h||h.q<q)return alert(T('You do not hold that many','त्यति कित्ता छैन'));const gain=amt-fee-h.p*q;a.cash+=amt-fee-Math.max(gain,0)*n('cg')/100;h.q-=q;a.hold=a.hold.filter(x=>x.q)}
  a.log.push(`${data.length&&date} ${side} ${q} ${s.symbol} @ ${s.price}`);put('paper',a);render()};
 $('#pb').onclick=()=>trade('BUY');$('#pso').onclick=()=>trade('SELL');
 $('#rst').onclick=()=>{if(confirm(T('Reset paper account?','रिसेट गर्ने?'))){put('paper',{cash:1e6,hold:[],log:[]});render()}};
}
