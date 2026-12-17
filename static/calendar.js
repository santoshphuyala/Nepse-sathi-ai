// Calendar data is supplied separately. Canonical dates are ISO Gregorian dates.
(() => {
 const pad = n => String(n).padStart(2, '0');
 const iso = t => new Date(t).toISOString().slice(0,10);
 const parseAD = value => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(value || '');
  if (!match) return null;
  const t = Date.UTC(+match[1], +match[2]-1, +match[3]);
  return iso(t) === `${match[1]}-${match[2]}-${match[3]}` ? t : null;
 };
 window.calendarADToBS = value => {
  const t = parseAD(value);
  return t === null ? null : window.ad2bsCal(t);
 };
 window.calendarBSToAD = (y,m,d) => {
  if (![y,m,d].every(Number.isInteger)) return null;
  const t = window.bsCal2ad(y,m,d);
  return t === null ? null : iso(t);
 };
 window.calendarFormat = (value, mode, nepali=false) => {
  const t = parseAD(value);
  if (t === null) return value || '—';
  const ad = iso(t), bs = window.calendarADToBS(ad);
  if (mode !== 'bs') return `${ad} AD`;
  if (!bs) return `${ad} AD`;
  const digits = s => nepali ? String(s).replace(/\d/g, d=>'०१२३४५६७८९'[+d]) : s;
  return `${digits(`${bs.y}-${pad(bs.m)}-${pad(bs.d)}`)} BS`;
 };
 window.calendarPicker = (id, label, value, mode, nepali=false) => {
  const e = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  if (mode !== 'bs') return `<label>${e(label)} (AD)<input type="date" data-date-id="${e(id)}" value="${e(value || '')}"></label>`;
  const today = new Date().toISOString().slice(0,10);
  const b = window.calendarADToBS(value || today) || {y:2081,m:1,d:1};
  const options = (list, selected) => list.map(([v,l])=>`<option value="${v}" ${v===selected?'selected':''}>${l}</option>`).join('');
  const years = Array.from({length:200},(_,i)=>[2000+i,2000+i]);
  const months = (nepali?'वैशाख जेठ असार साउन भदौ असोज कात्तिक मंसिर पुस माघ फागुन चैत':'Baisakh Jestha Asar Shrawan Bhadra Ashwin Kartik Mangsir Poush Magh Falgun Chaitra').split(' ').map((x,i)=>[i+1,x]);
  const days = Array.from({length:window.bsCalLens(b.y)[b.m-1]},(_,i)=>[i+1,i+1]);
  return `<fieldset class="date-picker" data-bs-picker="${e(id)}"><legend>${e(label)} (BS)</legend><select aria-label="${nepali?'वर्ष':'Year'}" data-bs-part="year">${options(years,b.y)}</select><select aria-label="${nepali?'महिना':'Month'}" data-bs-part="month">${options(months,b.m)}</select><select aria-label="${nepali?'दिन':'Day'}" data-bs-part="day">${options(days,b.d)}</select><button type="button" data-date-apply="${e(id)}">${nepali?'छान्नुहोस्':'Apply'}</button><button type="button" data-date-clear="${e(id)}">${nepali?'हटाउनुहोस्':'Clear'}</button>${value?'':`<small>${nepali?'मिति छान्नुहोस्':'Choose a date'}</small>`}</fieldset>`;
 };
})();
