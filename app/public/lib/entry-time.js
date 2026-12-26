import { escapeHTML as e } from './chart.js';
import { localInput, localParts, parseLocal, formatTime, dateFormat } from './time.js';

export const nativeInput=(at,zone)=>localInput(at,{timezone:zone,time_format:'24'});
export const entrySettings=(item,settings)=>({...settings,timezone:item?.timezone??item?.entry_timezone??settings.timezone});
// zone-short-1: British English has the European names (CET/CEST, GMT/BST) and writes most other zones as an offset from
// GMT. Such a zone gets its US English name where there is one (EST/EDT for New York); without one it stays an offset
// (GMT+9). US English comes second because it writes the European zones as offsets.
export function shortZone(at,zone) {
  const name=locale=>dateFormat({timeZone:zone,timeZoneName:'short'},locale).formatToParts(new Date(at)).find(p=>p.type==='timeZoneName').value;
  const isOffset=text=>/^(?:GMT|UTC)[+\-−]\d/.test(text),british=name();
  if(!isOffset(british))return british;
  const american=name('en-US');
  return isOffset(american)?british:american;
}
export function readableZone(zone) {
  const [region,...parts]=zone.split('/');
  return parts.length?`${parts.join(' / ').replaceAll('_',' ')} (${region})`:zone;
}
export function offsetMinutes(at,zone) {
  const instant=new Date(at).getTime(),p=localParts(instant,zone);
  return Math.round((Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`)-Math.floor(instant/1000)*1000)/60000);
}
export function utcOffset(at,zone) {
  const minutes=offsetMinutes(at,zone);
  if(!minutes)return 'UTC';
  const absolute=Math.abs(minutes),remainder=absolute%60;
  return `UTC${minutes<0?'-':'+'}${Math.floor(absolute/60)}${remainder?`:${String(remainder).padStart(2,'0')}`:''}`;
}
export function zoneOptionLabel(zone,at=Date.now()) {
  const parts=zone.split('/'),city=parts.length>1?parts.slice(1).join(' / ').replaceAll('_',' '):zone;
  if(zone==='UTC')return 'UTC';
  const short=shortZone(at,zone);
  return `${city}${/^(?:GMT|UTC)(?:[+\-−]\d.*)?$/.test(short)?'':`, ${short}`} (${utcOffset(at,zone)})`;
}
export function formZoneLabel(at,zone) {
  const short=shortZone(at,zone),offset=utcOffset(at,zone);
  return /^(?:GMT|UTC)(?:[+\-−]\d.*)?$/.test(short)?offset:`${short} (${offset})`;
}
export function zoneOptions(zone,at) {
  // One group per UTC offset at this moment, west to east; places alphabetical within each offset.
  const zones=[...new Set(['UTC',...(Intl.supportedValuesOf?.('timeZone')??[]),zone])];
  const rows=zones.map(value=>({value,label:zoneOptionLabel(value,at),offset:offsetMinutes(at,value)}));
  rows.sort((a,b)=>a.offset-b.offset||a.label.localeCompare(b.label,'en',{sensitivity:'base'})||(a.value<b.value?-1:a.value>b.value?1:0));
  const groups=new Map();
  for(const row of rows){const heading=utcOffset(at,row.value);if(!groups.has(heading))groups.set(heading,[]);groups.get(heading).push(`<option value="${e(row.value)}"${zone===row.value?' selected':''}>${e(row.label)}</option>`);}
  return [...groups].map(([heading,options])=>`<optgroup label="${e(heading)}">${options.join('')}</optgroup>`).join('');
}
// The website copies this module, so it has no catalog import; a caller passes its own label as HTML.
export function zoneSelect(zone,{name='timezone',hidden=false,at=Date.now(),label='Time zone'}={}) {
  return `<label${hidden?' hidden':''} data-zone-picker>${label}<select name="${e(name)}">${zoneOptions(zone,at)}</select></label>`;
}
// i18n-3-2: the words of the date and time fields. The website copies this module, which reaches no
// catalog: the app passes `say` (its translator's t); these English texts are the default, which
// test/i18n.test.mjs holds equal to the catalog's.
export const ENTRY_TEXT=Object.freeze({
  'common.time.after':'After',
  'common.time.before':'Before',
  'common.time.changeZone':'Change entry time zone: {zone}',
  'common.time.choose':'Choose a date and time.',
  'common.time.date':'Date',
  'common.time.enter12':'Enter a time like 2:30 PM.',
  'common.time.enter24':'Enter a time like 14:30.',
  'common.time.example12':'e.g. 2:30 PM',
  'common.time.example24':'e.g. 14:30',
  'common.time.gap':'{time} did not exist that night because the clocks went forward. Pick another time. {zone}.',
  'common.time.now':'Now',
  'common.time.repeated':'{time} happened twice that night. Before or after the clocks went back? {zone}.',
  'common.time.time':'Time',
  'common.time.timeOptional':'Time (optional)',
  'common.time.zone':'Time zone',
});
export const englishEntry=(key,values={})=>ENTRY_TEXT[key].replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?String(values[name]):all);
export function clockState(date,time,zone,say=englishEntry) {
  if(!date||!time)return {kind:'empty'};
  // i18n-4-2: parseLocal says a refused date or time in the same words (English without a translator).
  const words=say===englishEntry?undefined:{t:say};
  try{
    const earlier=parseLocal(date,time,{timezone:zone,time_format:'24'},'earlier',words);
    const later=parseLocal(date,time,{timezone:zone,time_format:'24'},'later',words);
    return {kind:earlier===later?'single':'repeated',earlier,later};
  }catch(error){
    if(error.code==='clock_gap')return {kind:'skipped',message:say('common.time.gap',{time,zone:readableZone(zone)})};
    return {kind:'invalid',message:error.message};
  }
}
export function clockQuestion(state,time,zone,fold='reject',say=englishEntry) {
  if(state.kind==='skipped')return `<p role="alert">${e(state.message)}</p>`;
  if(state.kind!=='repeated')return '';
  return `<p>${e(say('common.time.repeated',{time,zone:readableZone(zone)}))}</p><div class="button-row">${[['earlier','common.time.before'],['later','common.time.after']].map(([value,key])=>`<button type="button" data-clock-answer="${value}" aria-pressed="${fold===value}">${e(say(key))}</button>`).join('')}</div>`;
}
export function clockInstant(date,time,zone,fold='reject',say=englishEntry) {
  const state=clockState(date,time,zone,say);
  if(state.kind==='empty')throw new Error(say('common.time.choose'));
  if(state.kind==='skipped'||state.kind==='invalid')throw new Error(state.message);
  if(state.kind==='repeated'&&!['earlier','later'].includes(fold))throw new Error(say('common.time.repeated',{time,zone:readableZone(zone)}));
  return state[fold==='later'?'later':'earlier'];
}
export function entryInstant(original,fields,settings,originalZone=settings.timezone,say=englishEntry) {
  const zone=fields.timezone??settings.timezone,fold=fields.fold??'reject';
  if(original&&zone===originalZone){
    const old=nativeInput(Date.parse(original),zone),state=clockState(fields.date,fields.time,zone,say);
    const sameFold=state.kind!=='repeated'||fold==='reject'||Date.parse(state[fold])===Math.floor(Date.parse(original)/60000)*60000;
    if(old.date===fields.date&&old.time===fields.time&&sameFold)return original;
  }
  return clockInstant(fields.date,fields.time,zone,fold,say);
}
export function entryStamp(item,settings,kind,say=englishEntry) {
  const s=entrySettings(item,settings),at=Date.parse(item.occurred_at);
  return `${e(formatTime(at,s))} <button class="text-action zone-button" data-entry-zone="${kind}" data-id="${e(item.id)}" aria-label="${e(say('common.time.changeZone',{zone:readableZone(s.timezone)}))}">${e(shortZone(at,s.timezone))}</button>`;
}
// Each displayed value/status phrase moves together; separators remain ordinary text.
export function entryUnits(text) {
  return String(text).split(' · ').map(part=>`<span class="entry-unit">${e(part)}</span>`).join(' · ');
}
export function timeFields({zone,date,time='',optional=false,timeName='time',dateName='date',editableZone=true,now=Date.now(),fold='reject',timeFormat='24',hintId=`${timeName}-example`,say=englishEntry,dateLabel=e(say('common.time.date'))}) {
  const state=clockState(date,time||'12:00',zone,say),original=nativeInput(now,zone);
  const at=original.date===date&&original.time===time?now:state[fold==='later'?'later':'earlier']??now,label=formZoneLabel(at,zone);
  const example=e(say(timeFormat==='12'?'common.time.example12':'common.time.example24'));
  return `<div class="form-grid date-time-grid"><label>${dateLabel}<input name="${dateName}" type="date" required value="${e(date)}"></label><div><label>${e(say(optional?'common.time.timeOptional':'common.time.time'))}<span class="time-input" data-time-empty="${!time}"><input name="${timeName}" type="time"${optional?'':' required'} value="${e(time)}" aria-describedby="${e(hintId)}"><span class="time-example" aria-hidden="true">${example}</span></span></label><span class="visually-hidden" id="${e(hintId)}">${example}</span><div class="time-actions"><button type="button" data-time-now>${e(say('common.time.now'))}</button>${editableZone?`<button type="button" class="text-action zone-button" data-zone-toggle aria-expanded="false" aria-label="${e(say('common.time.changeZone',{zone:readableZone(zone)}))}">${e(label)}</button>`:`<span class="fine" data-zone-label>${e(label)}</span>`}</div></div></div>${editableZone?zoneSelect(zone,{hidden:true,at,label:e(say('common.time.zone'))}):''}<input type="hidden" name="fold" value="${e(fold)}"><div data-clock-question aria-live="polite"></div>`;
}
export function parseTypedTime(text) {
  const s=String(text??'').trim().toLowerCase().replace(/\s+/g,'').replace(/([ap])\.?m?\.?$/,'$1');
  if(!s)return '';
  const m=/^(\d{1,2})(?:[:.](\d{2})|(\d{2}))?([ap])?$/.exec(s);
  if(!m)return null;
  let hour=Number(m[1]);const minute=Number(m[2]??m[3]??0),half=m[4];
  if(minute>59)return null;
  if(half){if(hour<1||hour>12)return null;hour=hour%12+(half[0]==='p'?12:0);}
  else if(hour>23)return null;
  return `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
}
export function typedTimeText(value,format='24') {
  if(!value)return '';
  if(format!=='12')return value;
  const [h,m]=value.split(':').map(Number);
  return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`;
}
const finePointer=()=>typeof matchMedia==='function'&&matchMedia('(hover: hover) and (pointer: fine)').matches;
// The typed time's refusal and example in the app's format (i18n-3-2: exported so the texts can be drawn).
export const typedTimeTexts=(format,say=englishEntry)=>({message:say(format==='12'?'common.time.enter12':'common.time.enter24'),placeholder:say(format==='12'?'common.time.example12':'common.time.example24')});
// Desktop browsers draw time pickers in their own locale, so desktop types the time in the app's format.
function typeTimeOnDesktop(input,settings,date,say=englishEntry) {
  if(input.type!=='time'||!finePointer())return null;
  const format=settings?.time_format==='12'?'12':'24',doc=input.ownerDocument;
  const value=doc.createElement('input');value.type='hidden';value.name=input.name;value.value=input.value;
  const {message,placeholder}=typedTimeTexts(format,say);
  input.removeAttribute('name');input.type='text';input.autocomplete='off';input.spellcheck=false;input.maxLength=8;
  input.placeholder=placeholder;input.value=typedTimeText(value.value,format);
  input.closest('[data-time-empty]')?.setAttribute('data-time-typed','');input.after(value);
  input.addEventListener('input',()=>{const parsed=parseTypedTime(input.value);value.value=parsed??'';input.setCustomValidity(parsed===null?message:'');});
  input.addEventListener('blur',()=>{const parsed=parseTypedTime(input.value);if(parsed)input.value=typedTimeText(parsed,format);});
  date.addEventListener('click',()=>{try{date.showPicker?.();}catch{}});
  return {value,show(){if(value.value&&parseTypedTime(input.value)!==value.value){input.value=typedTimeText(value.value,format);input.setCustomValidity('');}}};
}
// plan-edit-zone-1: zoneOf gives the zone of a form whose zone a choice of its own can change (Edit plan). Each date, time and
// zone then keeps its answer about a repeated time, so a choice that is taken back leaves the form as it was.
export function bindTimeFields(form,{settings,original=null,timeName='time',dateName='date',now=Date.now,planDates=false,say=englishEntry,zoneOf=null}={}) {
  if(!form)return;
  const answers=new Map();
  const field=name=>form.querySelector(`[name="${name}"]`),date=field(dateName),zone=field('timezone'),fold=field('fold');
  let time=field(timeName);
  if(!time||!date||!fold)return;
  const typed=typeTimeOnDesktop(time,settings,date,say);
  if(typed)time=typed.value;
  let key,optionsKey;
  const refresh=()=>{
    const inputHost=form.querySelector('[data-time-empty]');
    typed?.show();
    if(inputHost)inputHost.dataset.timeEmpty=typed?'false':String(!time.value&&!time.validity?.badInput);
    const dates=planDates&&field('rule')?.value==='single'?[...form.querySelectorAll('[name="dates"]')].map(input=>input.value):[date.value];
    const z=zone?.value??zoneOf?.()??settings.timezone,next=JSON.stringify([dates,time.value,z]);
    if(next!==key){if(key!==undefined){if(zoneOf)answers.set(key,fold.value);fold.value=answers.get(next)??'reject';}key=next;
      if(original&&z===settings.timezone){const old=nativeInput(Date.parse(original),z);if(old.date===date.value&&old.time===time.value){const state=clockState(date.value,time.value,z);fold.value=Date.parse(state.later)===Math.floor(Date.parse(original)/60000)*60000?'later':'earlier';}}
    }
    const states=dates.map(d=>clockState(d,time.value,z,say)),state=states.find(s=>s.kind==='skipped')??states.find(s=>s.kind==='repeated')??states[0]??{kind:'empty'},host=form.querySelector('[data-clock-question]');
    if(host)host.innerHTML=clockQuestion(state,time.value,z,fold.value,say);
    const toggle=form.querySelector('[data-zone-toggle]');
    const label=toggle??form.querySelector('[data-zone-label]');
    if(label)label.textContent=formZoneLabel(state[fold.value==='later'?'later':'earlier']??clockState(dates[0],'12:00',z).earlier??now(),z);
    if(toggle)toggle.setAttribute('aria-label',say('common.time.changeZone',{zone:readableZone(z)}));
    const picker=form.querySelector('[data-zone-picker]');
    if(zone&&picker&&(!optionsKey||!picker.hidden)){
      const at=state[fold.value==='later'?'later':'earlier']??clockState(dates[0],'12:00',z).earlier??now(),nextOptions=JSON.stringify([z,at]);
      if(nextOptions!==optionsKey){zone.innerHTML=zoneOptions(z,at);optionsKey=nextOptions;}
    }
  };
  form.addEventListener('input',refresh);form.addEventListener('change',refresh);
  form.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button)return;
    if(button.hasAttribute('data-zone-toggle')){const picker=form.querySelector('[data-zone-picker]');picker.hidden=!picker.hidden;button.setAttribute('aria-expanded',String(!picker.hidden));if(!picker.hidden){refresh();zone.focus();}}
    if(button.hasAttribute('data-time-now')){const at=now(),z=zone?.value??zoneOf?.()??settings.timezone,input=nativeInput(at,z);date.value=input.date;time.value=input.time;refresh();const state=clockState(input.date,input.time,z);fold.value=Date.parse(state.later)===Math.floor(at/60000)*60000?'later':'earlier';refresh();form.dispatchEvent(new Event('input',{bubbles:true}));}
    if(button.dataset.clockAnswer){fold.value=button.dataset.clockAnswer;refresh();form.dispatchEvent(new Event('input',{bubbles:true}));}
  });
  refresh();
}
