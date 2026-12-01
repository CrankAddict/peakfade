import { addDays, localDate, validDate } from './planner.js';
import { checkInDay } from './check-ins.js';
import { amountWithUnit } from './chart.js';
import { weightDate, compareWeights, kgToUnit } from './logs.js';
import { providerShown } from './daily-metrics.js';
import { formatClock, countText } from './time.js';

export const RECAP_PERIODS=Object.freeze([['week','Week'],['month','Month']]);
// Low-to-high strip priority. Sentences and cells use these same distinct sets.
export const RECAP_ROWS=Object.freeze([
  {key:'feeling',label:'Feel',values:['Good','OK','Poor'],phrases:['Felt good','Felt OK','Felt poor'],empty:"How you felt wasn't recorded in this period."},
  {key:'hunger',label:'Hunger',values:['none','some','strong'],phrases:['No hunger','Some hunger','Strong hunger'],empty:"Hunger wasn't recorded in this period."},
  {key:'cravings',label:'Cravings',values:['none','some','strong'],phrases:['No cravings','Some cravings','Strong cravings'],empty:"Cravings weren't recorded in this period."},
  {key:'readiness',label:'Readiness',values:['high','ok','low'],phrases:['Readiness was high','Readiness was OK','Readiness was low'],empty:"Readiness wasn't recorded in this period."},
]);
export const SEVERITY_WORDS=['mild','moderate','severe','Severity not recorded'];
export const severityIndex=value=>[1,2,3].includes(value)?value-1:3;
export const effectKey=entry=>entry.effect_id!=null?`id:${entry.effect_id}`:`legacy:${entry.type??''}`;
export const recapDate=day=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(day+'T12:00:00Z'));
// Compact week range: 12–18 Oct 2026, 28 Sept – 4 Oct 2026, 29 Dec 2025 – 4 Jan 2026.
// Built from fixed parts so every browser shows the same text.
const recapPart=(day,options)=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',...options}).format(new Date(day+'T12:00:00Z'));
export function recapRange(start,end) {
  if(start.slice(0,7)===end.slice(0,7))return `${recapPart(start,{day:'numeric'})}–${recapDate(end)}`;
  if(start.slice(0,4)===end.slice(0,4))return `${recapPart(start,{day:'numeric',month:'short'})} – ${recapDate(end)}`;
  return `${recapDate(start)} – ${recapDate(end)}`;
}
const weekdays=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const weekdayIndex=day=>(new Date(day+'T12:00:00Z').getUTCDay()+6)%7;
export const weekStart=day=>addDays(day,-weekdayIndex(day));
export const recapWeekday=day=>weekdays[weekdayIndex(day)];
export const recapGridHeadings=p=>p.key==='week'?p.days.map(recapWeekday):weekdays;
export const recapGridOffset=p=>p.key==='month'?weekdayIndex(p.start):0;
export function recapDayNumber(day,p) {
  if(p.key==='month'&&p.rolling&&(day===p.start||day.endsWith('-01')))return recapPart(day,{day:'numeric',month:'short'});
  return String(Number(day.slice(-2)));
}
export const rollingLabel=period=>period==='week'?'Last 7 days':'Last 4 weeks';
const calendarStart=(day,period)=>period==='month'?day.slice(0,7)+'-01':weekStart(day);
export function shiftRecap(start,mode,step) {
  if(mode==='week')return addDays(start,step*7);
  const date=new Date(start.slice(0,7)+'-01T12:00:00Z');date.setUTCMonth(date.getUTCMonth()+step);
  return date.toISOString().slice(0,10);
}
export function recapPeriod(period='week',now=Date.now(),zone='UTC',anchor='') {
  const choice=RECAP_PERIODS.find(([key])=>key===period);
  if(!choice)throw new RangeError('Choose Week or Month.');
  const today=localDate(now,zone),current=calendarStart(today,period),rolling=!validDate(anchor);
  const start=rolling?addDays(today,period==='week'?-6:-27):calendarStart(anchor,period);
  const end=rolling?today:addDays(shiftRecap(start,period,1),-1);
  const days=[];for(let day=start;day<=end;day=addDays(day,1))days.push(day);
  const label=rolling?rollingLabel(period):start===current?`This ${period}`:start===shiftRecap(current,period,-1)?`Previous ${period}`:period==='month'?recapPart(start,{month:'long',year:'numeric'}):recapRange(start,end);
  return {key:period,label,rolling,today,start,end,current,days,reached:days.filter(day=>day<=today).length,partial:!rolling&&start===current,zone,now};
}
function inPeriod(day,at,dateOnly,period) {
  return validDate(day)&&day>=period.start&&day<=period.end&&day<=period.today&&(dateOnly||Number.isFinite(at)&&at<=period.now);
}
function rowModel(definition,days,valuesByDay,period) {
  const cells=days.map(day=>{
    const values=[...(valuesByDay.get(day)??[])].sort((a,b)=>a-b);
    return {day,values,state:day>period.today?'future':values.length?['low','mid','high','unknown'][values.at(-1)]:'missing',mixed:values.length>1};
  });
  const counts=definition.values.map((_,index)=>cells.filter(cell=>cell.values.includes(index)).length);
  return {...definition,cells,counts,recorded:cells.filter(cell=>cell.values.length).length};
}
// Date-only check-ins and weights retain their saved date. A date-only medicine
// value is rendered defensively without inventing a clock; current jabs are timed.
export function recapEntryDate(entry,kind,zone) {
  if(kind==='checkin'&&entry.time_not_set)return entry.local_date;
  if(kind==='weight'&&entry.date_only)return entry.entry_date;
  if(kind==='jab'&&validDate(entry.occurred_at))return entry.occurred_at;
  const at=Date.parse(entry.occurred_at);return Number.isFinite(at)?localDate(at,zone):'';
}
// 16a: with the API off, Garmin and Intervals.icu values count as Recap shows them (providerShown).
// The summary's first date covers every source, so it counts only with the API on; the loaded
// weights and wellness values are the whole history.
export function recapHistoryStart(data,now=Date.now()) {
  const today=localDate(now,data.settings.timezone),dates=[],on=data.api_enabled!==false;
  if(on&&data.metric_summary?.first_date&&data.metric_summary.first_date<=today)dates.push(data.metric_summary.first_date);
  for(const row of data.daily_metric_values??[])if((on||providerShown(data,row))&&row.local_date<=today)dates.push(row.local_date);
  for(const row of data.wellness_values??[])if((on||row.source_kind==='manual'||providerShown(data,row))&&row.local_date<=today)dates.push(row.local_date);
  for(const [key,kind] of [['jabs','jab'],['weights','weight'],['check_ins','checkin'],['side_effects','effect']])for(const row of data[key]??[]){
    const day=recapEntryDate(row,kind,data.settings.timezone),dateOnly=kind==='checkin'&&row.time_not_set||kind==='weight'&&row.date_only||kind==='jab'&&validDate(row.occurred_at);
    if(validDate(day)&&day<=today&&(dateOnly||Date.parse(row.occurred_at)<=now))dates.push(day);
  }
  return dates.sort()[0]??'';
}
export function recapNavigation(data,{period='week',anchor='',now=Date.now()}={}) {
  const initial=recapPeriod(period,now,data.settings.timezone,anchor),first=recapHistoryStart(data,now);
  const minStart=first?calendarStart(first,period):initial.current;
  const selected=initial.rolling?initial.current:initial.start;
  const start=selected<minStart?minStart:selected>initial.current?initial.current:selected;
  const bounds=start===selected?initial:recapPeriod(period,now,data.settings.timezone,start);
  return {...bounds,first,minStart,hasHistory:!!first,canPrevious:start>minStart,canNext:start<initial.current};
}
export function changeRecap(data,options,action,value) {
  const p=recapNavigation(data,options);let period=p.key,anchor=p.rolling?'':p.start;
  if(action==='mode'){period=value;if(p.partial&&value!==p.key)anchor=p.today;}
  else if(action==='step'){
    const step=Number(value);
    if(step===-1&&p.canPrevious||step===1&&p.canNext)anchor=shiftRecap(p.rolling?p.current:p.start,p.key,step);
  }
  else if(action==='current')anchor='';
  else if(action==='pick')anchor=value;
  const next=recapNavigation(data,{...options,period,anchor});
  return {period:next.key,anchor:next.rolling?'':next.start};
}
export function recapMedicine(data,entry) {
  const medicine=(data.choices??[]).find(row=>row.id===(entry.medication_id??entry.brand_id??entry.custom_id));
  const substance=(data.substances??[]).find(row=>row.id===(entry.custom_id??entry.substance_id));
  return {name:medicine?.name??substance?.name??'Medicine',route:medicine?.route??substance?.route??'Injection'};
}
export function recap(data,{period='week',anchor='',now=Date.now()}={}) {
  const bounds=recapNavigation(data,{period,anchor,now}),byDay=new Map(bounds.days.map(day=>[day,{day,checkins:[],effects:[],weights:[],medicines:[]}]));
  for(const entry of data.jabs??[]){
    const at=Date.parse(entry.occurred_at),dateOnly=validDate(entry.occurred_at),day=recapEntryDate(entry,'jab',bounds.zone);
    if(inPeriod(day,at,dateOnly,bounds))byDay.get(day).medicines.push(entry);
  }
  for(const entry of data.check_ins??[]){
    const at=Date.parse(entry.occurred_at),day=entry.time_not_set?entry.local_date:Number.isFinite(at)?checkInDay(entry,bounds.zone):'';
    if(inPeriod(day,at,!!entry.time_not_set,bounds))byDay.get(day).checkins.push(entry);
  }
  for(const entry of data.side_effects??[]){
    const at=Date.parse(entry.occurred_at),day=Number.isFinite(at)?localDate(at,bounds.zone):'';
    if(inPeriod(day,at,false,bounds))byDay.get(day).effects.push(entry);
  }
  for(const entry of data.weights??[]){
    const at=Date.parse(entry.occurred_at),dateOnly=!!entry.date_only&&!!entry.entry_date;
    const day=dateOnly?entry.entry_date:Number.isFinite(at)?weightDate(entry,bounds.zone):'';
    if(inPeriod(day,at,dateOnly,bounds))byDay.get(day).weights.push(entry);
  }
  const days=[...byDay.values()],rows=RECAP_ROWS.map(def=>rowModel(def,bounds.days,new Map(days.map(day=>[day.day,new Set(day.checkins.map(entry=>def.values.indexOf(entry[def.key])).filter(i=>i>=0))])),bounds));
  const effects=new Map();
  for(const day of days)for(const entry of day.effects){
    const key=effectKey(entry),type=(data.effect_types??[]).find(t=>t.id===entry.effect_id);
    if(!effects.has(key))effects.set(key,{key,label:type?.name??entry.type??'Side effect',own:!!type&&!type.builtin,values:SEVERITY_WORDS,valuesByDay:new Map()});
    const row=effects.get(key);if(!row.valuesByDay.has(day.day))row.valuesByDay.set(day.day,new Set());
    row.valuesByDay.get(day.day).add(severityIndex(entry.severity));
  }
  const effectRows=[...effects.values()].sort((a,b)=>a.label.localeCompare(b.label)||a.key.localeCompare(b.key)).map(({valuesByDay,...def})=>rowModel(def,bounds.days,valuesByDay,bounds));
  const types=new Set([...(data.jabs??[]),...(data.plans??[])].map(entry=>recapMedicine(data,entry).route));
  const medicines=[['Injection','Injections'],['By mouth','By mouth']].filter(([route])=>types.has(route)).map(([route,label])=>({route,label,cells:days.map(day=>({day:day.day,count:day.medicines.filter(entry=>recapMedicine(data,entry).route===route).length}))}));
  return {period:bounds,days,rows,effects:effectRows,medicines,checkinDays:days.filter(day=>RECAP_ROWS.some(def=>day.checkins.some(entry=>def.values.includes(entry[def.key])))).length,
    weights:days.flatMap(day=>day.weights).sort((a,b)=>compareWeights(a,b,bounds.zone))};
}
export const answerClauses=row=>row.counts.flatMap((count,i)=>count?[`${row.phrases[i]} on ${countText(count,'day')}`]:[]);
export function effectSentence(row) {
  const severities=row.counts.flatMap((count,i)=>count?[`${SEVERITY_WORDS[i]} on ${countText(count,'day')}`]:[]);
  return `${row.label} on ${countText(row.recorded,'day')} (${severities.join(', ')}).`;
}
export function recapWeight(model,settings) {
  const rows=model.weights;if(!rows.length)return '';
  const first=rows[0],last=rows.at(-1),zone=settings.timezone,unit=settings.weight_unit??'kg';
  const value=row=>amountWithUnit(kgToUnit(row.kg,unit).toFixed(1),unit);
  const date=row=>recapDate(weightDate(row,zone));
  const count=countText(rows.length,'weigh-in');
  if(rows.length===1)return `${value(last)} on ${date(last)} · ${count}`;
  if(weightDate(first,zone)===weightDate(last,zone))return `${value(last)} on ${date(last)}${last.date_only?' · Time not set':` at ${formatClock(Date.parse(last.occurred_at),settings)}`} · ${count}`;
  return `${value(first)} (${date(first)}) to ${value(last)} (${date(last)}) · ${count}`;
}
