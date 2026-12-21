import { parseDecimal } from './decimal.js';
import { DAY } from './engine.js';
import { medicationUnit, medicationRoute, orderedMedications } from './catalog.js';
import { numberFormat } from './time.js';
import { CHECK_IN_ROWS, checkInDay } from './check-ins.js';
import { localDate, dateDistance, addDays, occurrences, nextPlannedOccurrence, UPCOMING_DAYS, wallInstant, validDate } from './planner.js';
import { storedSubstance, componentsOf, sameProduct } from './composition.js';

export const EFFECTS = ['Nausea','Vomiting','Diarrhoea','Constipation','Stomach pain','Indigestion','Less appetite','Burping','Heartburn','Tiredness','Headache','Injection site reaction'];
export const defaultEffects = () => EFFECTS.map((name,i) => ({id:`effect-${i+1}`,name,active:1,builtin:1}));
// A built-in side effect's place in that list, by its id and only while it has its own name, or -1.
export function builtinEffect(type) {
  const index = type?.builtin ? Number(/^effect-([1-9]\d*)$/.exec(type.id)?.[1] ?? 0) - 1 : -1;
  return EFFECTS[index] !== undefined && EFFECTS[index] === type.name ? index : -1;
}
export const SEVERITIES =['Mild','Moderate','Severe'];
export const FEELINGS = ['Good','OK','Poor'];
export const APPETITE_RATINGS = Object.freeze({none:'None',some:'Some',strong:'Strong'});
export const QUICK_EFFECT_IDS = ['effect-4','effect-1','effect-3','effect-2','effect-5','effect-10'];
export const kgToUnit = (kg, unit) => unit === 'lb' ? kg / 0.45359237 : kg;
export const unitToKg = (value, unit) => unit === 'lb' ? value * 0.45359237 : value;
// i18n-4-2: the refusals of these checks by key and code, in the translator passed as i18n (its t). The server and the
// website pass none and say this English copy, which test/i18n.test.mjs holds equal to the catalog. 87b: the profile
// checks say the fields' own sentences (amount-field.js); a fractional feet value, which no field message covers,
// keeps its sentence. In feet and inches, the height's limits are the whole inches inside 100 to 250 cm.
export const LOGS_TEXT=Object.freeze({
  'common.amount.goalWeight':'Enter a goal weight from {min} to {max} {unit}.',
  'common.amount.height':'Enter a height from {min} to {max} {unit}.',
  'common.amount.heightFeet':'Enter a height from {min} to {max}.',
  'common.amount.inches':'Enter inches from 0 to less than 12.',
  'errors.check.batch':'Choose a positive batch size.',
  'errors.check.chooseDate':'Choose a valid date.',
  'errors.check.cycles':'Choose 1 to 32 cycles.',
  'errors.check.logFilter':'Choose a log filter.',
  'errors.check.month':'Choose a valid month.',
  'errors.profile.feetInches':'Enter whole feet and inches from 0 to less than 12.',
  'errors.profile.weightStart':'Choose a valid weight change start date.',
});
const fillText=(text,values)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?String(values[name]??''):all);
const logsRefusal=(i18n,key,code,values={})=>Object.assign(new RangeError(i18n?i18n.t(key,values):fillText(LOGS_TEXT[key],values)),{code});
// The limits as the fields state them: 3 ft 4 in (101.6 cm) and 8 ft 2 in (248.92 cm) are the whole inches inside
// 100 to 250 cm, as 45 and 881 lb are inside 20 to 400 kg.
export const HEIGHT_LIMITS=Object.freeze({cm:{min:100,max:250,unit:'cm'},feet:{min:'3 ft 4 in',max:'8 ft 2 in'},goal:{min:20,max:400,unit:'kg'}});
export function validateProfile({height_cm,goal_weight_kg},i18n) {
  for(const [value,min,max,key,code,values] of [[height_cm,100,250,'common.amount.height','height_range',HEIGHT_LIMITS.cm],[goal_weight_kg,20,400,'common.amount.goalWeight','goal_weight_range',HEIGHT_LIMITS.goal]]) {
    if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max))throw logsRefusal(i18n,key,code,values);
  }
  return {height_cm,goal_weight_kg};
}
export function cmToFeetInches(cm,precision=null) {
  if(cm==null)return {feet:'',inches:''};
  validateProfile({height_cm:cm,goal_weight_kg:null});
  const total=precision==null?cm/2.54:Number((cm/2.54).toFixed(precision)),feet=Math.floor(total/12);return {feet,inches:total-feet*12};
}
export function feetInchesToCm(feet,inches,i18n) {
  if(!Number.isInteger(feet)||feet<0)throw logsRefusal(i18n,'errors.profile.feetInches','feet_whole');
  if(typeof inches!=='number'||!Number.isFinite(inches)||inches<0||inches>=12)throw logsRefusal(i18n,'common.amount.inches','inches_range');
  try{return validateProfile({height_cm:(feet*12+inches)*2.54,goal_weight_kg:null}).height_cm;}
  catch{throw logsRefusal(i18n,'common.amount.heightFeet','height_feet_range',HEIGHT_LIMITS.feet);}
}
export const bmi=(kg,heightCm)=>kg==null||heightCm==null?null:kg/(heightCm/100)**2;
export const weightDate = (w, zone) => w.date_only && w.entry_date ? w.entry_date : localDate(Date.parse(w.occurred_at),zone);
export const compareWeights = (a,b,zone) => weightDate(a,zone).localeCompare(weightDate(b,zone)) || a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id);
export function validateWeightStart(value,i18n){
  if(value!==null&&value!=='first_weigh_in'&&!validDate(value))throw logsRefusal(i18n,'errors.profile.weightStart','weight_start');
  return value;
}
export function firstDoseDate(jabs,zone){
  let earliest=Infinity;
  for(const jab of jabs??[]){const at=Date.parse(jab.occurred_at);if(at<earliest)earliest=at;}
  return Number.isFinite(earliest)?localDate(earliest,zone):null;
}
export function weightFacts(weights, now, zone, profile={}, firstDose=null) {
  const today=localDate(now,zone), cutoff=addDays(today,-28);
  const sorted=weights.filter(w=>weightDate(w,zone)<=today).sort((a,b)=>compareWeights(a,b,zone));
  const last=sorted.at(-1),anchor=sorted.filter(w=>weightDate(w,zone)<=cutoff).at(-1);
  const setting=profile.weight_change_start,custom=validDate(setting);
  const start_rule=custom?'chosen_date':setting==='first_weigh_in'||!firstDose?'first_weigh_in':'first_dose';
  const start_date=custom?setting:start_rule==='first_dose'?firstDose:sorted.length?weightDate(sorted[0],zone):null;
  // Multiple manual weigh-ins can survive effective source selection. Use the day's latest value.
  let first;
  if(start_date&&start_date<=today&&last){
    const baselineDay=sorted.findLast(w=>weightDate(w,zone)<=start_date)??sorted[0];
    const day=weightDate(baselineDay,zone);
    first=sorted.findLast(w=>weightDate(w,zone)===day);
  }
  const baseline_weigh_in_date=first?weightDate(first,zone):null;
  const days=first?Math.max(0,dateDistance(start_date,weightDate(last,zone))):0;
  const sinceFirst=first&&first!==last&&weightDate(last,zone)>=start_date?last.kg-first.kg:null;
  const startBMI=bmi(first?.kg,profile.height_cm),currentBMI=bmi(last?.kg,profile.height_cm);
  const {average,trend}=weightTrend(sorted,now,zone);
  return {first,last,anchor,cutoff,sinceFirst,days,start_date,start_rule,baseline_weigh_in_date,
    fourWeeks:anchor && last && weightDate(last,zone)>cutoff ? last.kg-anchor.kg : null,
    percent:sinceFirst==null?null:sinceFirst/first.kg*100,perWeek:sinceFirst!=null&&days>=7?sinceFirst/(days/7):null,
    startBMI,currentBMI,bmiChange:sinceFirst==null||startBMI==null?null:currentBMI-startBMI,
    goal:profile.goal_weight_kg??null,toGoal:profile.goal_weight_kg!=null&&last?Math.max(0,last.kg-profile.goal_weight_kg):null,
    // 155a: present only when the minimum is met; never an estimate from fewer days.
    ...(average.kg==null?{}:{average7d:average.kg,average7dDays:average.count}),
    ...(trend.kgPerWeek==null?{}:{trend28dPerWeek:trend.kgPerWeek,trend28dDays:trend.count})};
}
// 155a: Section 11's body weight trend (Body Weight Handling). Local calendar
// days in the given zone, D = today. Each day with a weigh-in has one weight:
// its latest entry by compareWeights, as for the latest weight. Callers pass
// effectiveWeights, so a Manual value already counts over imported ones that
// day. Days count, not entries.
export const WEIGHT_TREND=Object.freeze({average:Object.freeze({length:7,minimum:4}),trend:Object.freeze({length:28,minimum:14})});
// Python's round(value, 3), as Section 11 stores the slope: an exact binary
// half (an odd multiple of 1/16) goes to the even last digit.
export function roundSlope(value) {
  const sixteenths=value*16;
  if(Number.isInteger(sixteenths)&&sixteenths%2!==0){const low=Math.floor(value*1000);return (low%2===0?low:low+1)/1000;}
  return Number(value.toFixed(3));
}
const mean=values=>values.reduce((sum,v)=>sum+v,0)/values.length;
// The one weight of each local day with a weigh-in, from..to inclusive.
export function dayWeights(weights, zone, from='', to='9999-12-31') {
  const byDay=new Map();
  for(const w of weights){
    const day=weightDate(w,zone);if(day<from||day>to)continue;
    const old=byDay.get(day);if(!old||compareWeights(old,w,zone)<0)byDay.set(day,w);
  }
  return byDay;
}
// The 7-day average for day D from those day weights: the mean of D-6..D
// (oldest first), only with at least 4 such days. The "7-day average" fact
// and (167a) the weight chart's line both use it.
export function sevenDayAverage(byDay, today) {
  const {length,minimum}=WEIGHT_TREND.average,rows=[];
  for(let back=length-1;back>=0;back--){const w=byDay.get(addDays(today,-back));if(w)rows.push(w);}
  return {length,minimum,from:addDays(today,1-length),to:today,count:rows.length,rows,kg:rows.length>=minimum?mean(rows.map(w=>w.kg)):null};
}
export function weightTrend(weights, now, zone) {
  const today=localDate(now,zone),t=WEIGHT_TREND.trend,from=addDays(today,1-t.length),byDay=dayWeights(weights,zone,from,today);
  // x is days since D-27 (the first day of the 28-day window).
  const points=[...byDay].sort(([x],[y])=>x.localeCompare(y)).map(([day,weight])=>({day,x:dateDistance(from,day),kg:weight.kg,weight}));
  let kgPerWeek=null;
  if(points.length>=t.minimum){
    const mx=mean(points.map(p=>p.x)),my=mean(points.map(p=>p.kg)),sxx=points.reduce((sum,p)=>sum+(p.x-mx)**2,0);
    if(sxx>0)kgPerWeek=roundSlope(points.reduce((sum,p)=>sum+(p.x-mx)*(p.kg-my),0)/sxx*7);
  }
  return {today,average:sevenDayAverage(byDay,today),
    trend:{...t,from,to:today,count:points.length,rows:points.map(p=>p.weight),kgPerWeek}};
}
// 167a: the chart's 7-day average, one entry per local day with a weigh-in
// (oldest first); kg is null where that day's average is below its minimum.
export function dailyAverages(weights, zone) {
  const byDay=dayWeights(weights,zone);
  return [...byDay.keys()].sort().map(day=>{const {kg,count}=sevenDayAverage(byDay,day);return {day,kg,count};});
}
// The substance a stored dose keeps (composition.js storedSubstance): a combination's is its anchor.
export const substanceOf = j => storedSubstance(j);
export const medicationOf = j => j.medication_id ?? j.brand_id ?? j.custom_id;
// dose-reports-1 (Glemway/CagriSema step 7): the product a dose, plan or planned dose belongs to, which report groups and
// symptom history are keyed by. For a product of one substance it is that substance (or custom medicine), as substanceOf,
// so Wegovy and Ozempic stay one medicine as before. For a combination it is its substances in label order
// ("semaglutide+cagrilintide"): matched by composition, so CagriSema and Glemway are one product, never one cause per substance.
export const productOf = (data, row) => componentsOf(data, row).join('+');
// productOf for each of these doses, worked out once (attribution looks at every dose for every entry).
export function productKeys(data, jabs) {
  const keys=new Map(jabs.map(j=>[j,productOf(data,j)]));
  return j=>keys.get(j)??productOf(data,j);
}
// A combination product's name: its drug-name entry (CagriSema before Glemway in catalog order), as composition.js lineName.
export const productName = (data, key) => orderedMedications((data?.choices??[]).filter(m=>productOf(data,{medication_id:m.id})===key))[0]?.name;
export const daySince = (jab, at, zone) => dateDistance(localDate(Date.parse(jab.occurred_at),zone),localDate(at,zone));
const chronological = (a,b) => Date.parse(a.occurred_at)-Date.parse(b.occurred_at) || a.id.localeCompare(b.id);
// keyOf gives each dose's key: its stored substance unless the caller passes the product (productOf), as the report,
// Overview's day pattern, Tip and "Your logs" do, and side-effects.csv while the combination switch is on (export.js).
export function attributeEffect(entry, jabs, zone, keyOf = substanceOf) {
  const at=Date.parse(entry.occurred_at),history=new Map();
  for(const jab of [...jabs].sort(chronological)) if(Date.parse(jab.occurred_at)<=at){const key=keyOf(jab);if(!history.has(key))history.set(key,[]);history.get(key).push(jab);}
  return [...history].flatMap(([substance,list])=>{
    const jab=list.at(-1),previous=list.at(-2),last=Date.parse(jab.occurred_at);
    const window=Math.max(14*DAY,previous?2*(last-Date.parse(previous.occurred_at)):0);
    return at-last<=window?[{substance,jab_id:jab.id,day:daySince(jab,at,zone)}]:[];
  });
}
export function feelingAt(feeling,zone,now) {
  if(feeling.local_date>localDate(now,zone))return null;
  if(feeling.local_date===localDate(now,zone))return now;
  // A daily feeling has no reported time. Relate it to the latest jab by the
  // end of that local day, rather than inventing a symptom time at noon.
  for(let minute=1439;minute>=0;minute--){
    const at=wallInstant(feeling.local_date,`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`,zone,'later');
    if(at!=null)return at+59999;
  }
  return null;
}
export function completedCycles(jabs, substance, now, keyOf = substanceOf) {
  const distinct=new Map();
  for(const j of [...jabs].filter(j=>keyOf(j)===substance && Date.parse(j.occurred_at)<=now).sort(chronological))distinct.set(Date.parse(j.occurred_at),j);
  const sorted=[...distinct.values()];
  return sorted.slice(0,-1).map((jab,i)=>({jab,start:Date.parse(jab.occurred_at),end:Date.parse(sorted[i+1].occurred_at)}));
}
// dose-reports-1: `substance` is a product key (productOf): a product's cycles and symptoms are its own doses' only.
export function cycleGrid(data, substance, {now=Date.now(),count=8}={}) {
  if(!Number.isInteger(count)||count<1||count>32)throw logsRefusal(data.i18n,'errors.check.cycles','cycle_count');
  const keyOf=productKeys(data,data.jabs),zone=data.settings.timezone,cycles=completedCycles(data.jabs,substance,now,keyOf).slice(-count);
  const rows=new Map([['feeling-poor',{id:'feeling-poor',name:'Felt poor',exact:new Map()}]]);
  const entries=[...(data.side_effects??[]),...(data.check_ins??[]).filter(f=>f.feeling==='Poor').flatMap(f=>{const at=f.time_not_set?feelingAt(f,zone,now):Date.parse(f.occurred_at);return at==null?[]:[{occurred_at:new Date(at).toISOString(),effect_id:'feeling-poor',type:'Felt poor',severity:0}];})];
  for(const entry of entries) {
    const at=Date.parse(entry.occurred_at),index=cycles.findIndex(c=>at>=c.start&&at<c.end);if(index<0)continue;
    if(!attributeEffect(entry,data.jabs,zone,keyOf).some(a=>a.substance===substance))continue;
    const day=daySince(cycles[index].jab,at,zone),id=entry.effect_id??entry.type;
    if(!rows.has(id))rows.set(id,{id,name:(data.effect_types??[]).find(e=>e.id===id)?.name??entry.type,exact:new Map()});
    const row=rows.get(id);
    if(!row.exact.has(day))row.exact.set(day,{cycles:new Set(),severity:0});
    const cell=row.exact.get(day);cell.cycles.add(index);cell.severity=Math.max(cell.severity,entry.severity);
  }
  return {cycles,rows:[...rows.values()].sort((a,b)=>a.name.localeCompare(b.name)),count:cycles.length};
}
// 59a: the "Your logs" sentence. This module reaches no catalog (the Worker and the website use it), so
// the English form is chosen here: "dose" for one. yourLogs needs 3 or more doses, so no screen shows one yet.
export const yourLogsText=(name,day,count,total)=>`Your logs: ${name} on day ${day} after ${count===total?'each':count} of your last ${total} ${total===1?'dose':'doses'}.`;
// The stored name is checked; shown gives the name a person reads.
export function yourLogs(data, substance, day, now, count=8, shown=row=>row.name) {
  const grid=cycleGrid(data,substance,{now,count});if(grid.count<3)return [];
  return grid.rows.filter(r=>(r.exact.get(day)?.cycles.size??0)>=Math.ceil(grid.count/2) && /^[\p{L} '\-]+$/u.test(r.name) && !/\b(dose|mg|iu|ml|take|skip|stop|start|inject|increase|decrease|should|must|urgent)\b/i.test(r.name)).map(r=>({
    effect:r.name,count:r.exact.get(day).cycles.size,total:grid.count,day,label:shown(r).toLocaleLowerCase('en'),
    text:yourLogsText(shown(r).toLocaleLowerCase('en'),day,r.exact.get(day).cycles.size,grid.count),
  }));
}
// Exact-day history retained for Overview's Watch and Your logs. dose-reports-1: one row per product (productOf): each
// product of one substance in the data's order, as before, then each combination product, named by its drug-name entry.
export function sideEffectDays(data,{now=Date.now()}={}) {
  const combined=[...new Set(data.jabs.filter(j=>componentsOf(data,j).length>1).map(j=>productOf(data,j)))];
  return [...data.substances.filter(s=>data.jabs.some(j=>productOf(data,j)===s.id)),...combined.map(key=>({id:key,name:productName(data,key)??key}))].map(substance=>{
    const grid=cycleGrid(data,substance.id,{now,count:8});
    const hasEffects=grid.rows.some(row=>row.id!=='feeling-poor'&&row.exact.size);
    const effects=hasEffects?grid.rows.filter(row=>row.exact.size).map(row=>({id:row.id,name:row.name})):[];
    const exactDays=[...new Set(grid.rows.flatMap(row=>[...row.exact.keys()]))].sort((a,b)=>a-b).map(day=>({day,
      effects:effects.map(effect=>{const cell=grid.rows.find(row=>row.id===effect.id).exact.get(day);return {id:effect.id,count:cell?.cycles.size??0,highestSeverity:cell?.severity??null};})}));
    return {substance:substance.id,name:substance.name,count:grid.count,effects,exactDays};
  });
}

export const LOG_BATCH_SIZE=40;
export const LOG_FILTERS=[['all','All'],['jab','Doses'],['weight','Weight'],['effect','Side effects'],['checkin','Check-ins'],...CHECK_IN_ROWS.map(row=>[row.key,row.label])];
export const matchesLogFilter=(row,filter)=>filter==='all'||row.kind===filter||(row.kind==='checkin'&&CHECK_IN_ROWS.some(r=>r.key===filter)&&row.item[filter]!=null);
export const newestLogFirst=(a,b)=>b.day.localeCompare(a.day)||(b.at??-Infinity)-(a.at??-Infinity)||a.kind.localeCompare(b.kind)||String(a.id).localeCompare(String(b.id));
export function allLogEntries(data,{now=Date.now()}={}) {
  const zone=data.settings.timezone,entries=[];
  for(const [kind,key] of [['jab','jabs'],['weight','weights'],['effect','side_effects']])for(const item of data[key]??[]) {
    const at=Date.parse(item.occurred_at),dateOnly=kind==='weight'&&item.date_only;
    entries.push({kind,id:item.id,day:dateOnly?item.entry_date:localDate(at,zone),at:dateOnly?null:at,item});
  }
  for(const item of data.check_ins??[])entries.push({kind:'checkin',id:item.id,day:checkInDay(item,zone),at:item.time_not_set?null:Date.parse(item.occurred_at),item});
  for(const item of data.vials??[]) {
    const first=supplyJabs(item,data,now)[0];
    const day=item.first_used_override??(first?localDate(Date.parse(first.occurred_at),zone):null);
    if(day)entries.push({kind:'vial',id:item.id,day,at:null,item});
  }
  return entries.sort(newestLogFirst);
}
// dose-options-1 (488): search in All entries. Text and query are folded alike: upper case,
// accents (Fältöversten matches "faltoversten"; a search should find too much rather than
// nothing on a phone keyboard), the two decimal marks ("2,5" is "2.5"), non-breaking spaces
// and the space before a unit ("2.5 mg" is "2.5mg"). Every word typed must be in the row, in
// any order. A word that starts with a decimal amount does not match inside a longer number
// ("2.5" is not in 12.5 mg); any other word matches anywhere ("2417" is in "L-2417").
export const SEARCH_LENGTH=100;
// The words vialUnits shows after a number; a page in another language passes its own.
export const UNIT_WORDS=Object.freeze(['unit','units']);
const foldWords=text=>String(text??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/g,' ');
const unitSpace=words=>new RegExp(`(\\d) (?=(?:${['mg','iu','kg','lb','ml',...words.map(word=>foldWords(word).trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))].join('|')})\\b)`,'g');
const defaultUnitSpace=unitSpace(UNIT_WORDS);
const fold=(text,space)=>foldWords(text).replace(/(\d),(?=\d)/g,'$1.').replace(space,'$1').trim();
export const searchText=(text,words=UNIT_WORDS)=>fold(text,words===UNIT_WORDS?defaultUnitSpace:unitSpace(words));
export function logMatcher(query,unitWords=UNIT_WORDS) {
  const space=unitWords===UNIT_WORDS?defaultUnitSpace:unitSpace(unitWords);
  const words=fold(query,space).split(' ').filter(Boolean);
  if(!words.length)return null;
  const tests=words.map(word=>{
    if(!/^\d+\.\d/.test(word))return text=>text.includes(word);
    const amount=new RegExp('(?:^|[^\\d])'+word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
    return text=>amount.test(text);
  });
  return text=>{const folded=fold(text,space);return tests.every(test=>test(folded));};
}
export function logPage(data,{now=Date.now(),filter='all',date='',limit=LOG_BATCH_SIZE,match=null}={}) {
  if(!LOG_FILTERS.some(([value])=>value===filter))throw logsRefusal(data.i18n,'errors.check.logFilter','log_filter');
  if(date&&!validDate(date))throw logsRefusal(data.i18n,'errors.check.chooseDate','log_date');
  if(!Number.isInteger(limit)||limit<1)throw logsRefusal(data.i18n,'errors.check.batch','log_batch');
  const entries=allLogEntries(data,{now}).filter(row=>matchesLogFilter(row,filter)&&(!match||match(row)));
  const start=date?entries.findIndex(row=>row.day<=date):0;
  const available=start<0?[]:entries.slice(start),rows=available.slice(0,limit),groups=[];
  for(const row of rows){if(groups.at(-1)?.day!==row.day)groups.push({day:row.day,entries:[]});groups.at(-1).entries.push(row);}
  return {groups,shown:rows.length,more:available.length>rows.length,target:rows[0]?.day??null,missing:!!date&&rows[0]?.day!==date,total:entries.length,newest:entries[0]?.day??null};
}
export function monthLogEntries(data,month,{now=Date.now()}={}) {
  if(!validDate(`${month}-01`))throw logsRefusal(data.i18n,'errors.check.month','log_month');
  const today=localDate(now,data.settings.timezone),first=Date.parse(`${month}-01T00:00:00Z`),next=new Date(first);next.setUTCMonth(next.getUTCMonth()+1);
  // Widen the retrieval interval, then classify actual instants in Settings.
  // This also works when a local midnight does not exist at a clock change.
  const planned=occurrences(data,first-2*DAY,next.getTime()+2*DAY).filter(o=>o.status!=='done').map(item=>({
    kind:'occurrence',id:item.id,day:item.at==null?item.original_date:localDate(item.at,data.settings.timezone),at:item.at,item,
  }));
  // Date-only entries count from their local date; timed rows use the exact instant.
  return [...allLogEntries(data,{now}),...planned].filter(row=>row.day.slice(0,7)===month&&(row.at==null?row.day<=today:row.at<=now)).sort(newestLogFirst);
}
// The medicine selector stores one vial_id. The separate Used links consume accessories.
export const supplyTotal = supply => supply?.total_iu ?? supply?.total_mg;
const mlFormats = [2, 3].map(maximumFractionDigits => numberFormat({useGrouping:false, maximumFractionDigits}));
export function vialUnits(data, dose, ids, word=count=>UNIT_WORDS[count===1?0:1]) {
  if (ids.length !== 1 || !ids[0]) return '';
  const vial = data.vials?.find(v => v.id === ids[0]);
  if (vial?.type !== 'Vial' || !(supplyTotal(vial) > 0 && vial.total_ml > 0)) return '';
  const ml = parseDecimal(dose) / (supplyTotal(vial) / vial.total_ml);
  const units = Number((ml * 100).toPrecision(15));
  if (!(units > 0) || !Number.isFinite(units)) return '';
  const whole = Number.isInteger(units), count = whole ? units : Number(units.toPrecision(12));
  const volume = mlFormats[ml < 0.1 ? 1 : 0].format(Number(ml.toPrecision(15)));
  return `${whole ? '=' : '≈'} ${count} ${word(units)} (${volume === '0' ? 'less than 0.001' : volume} mL)`;
}
export function loggedVialUnits(data,jab,word) {
  const units = vialUnits(data,jab.dose,[jab.vial_id],word);
  return units ? ' ' + units : '';
}

// dose-pens-1: a CagriSema-logged dose may use a Glemway-logged pen, and the reverse (composition.js sameProduct). Every
// other medicine keeps its own supplies.
export function compatibleSupplies(data,medication,original=null) {
  const oral=medicationRoute(data,medication)==='By mouth'&&medicationUnit(data,medication)!=='IU';
  return (data.vials??[]).filter(v=>sameProduct(data,medicationOf(v),medication) &&
    (oral?v.type==='Pack':['Pen','Vial'].includes(v.type)) && (v.active||v.id===original?.vial_id));
}
export const usedSupplyIds=(data,jabId)=>(data.jab_supply_uses??[]).filter(use=>use.jab_id===jabId).map(use=>use.supply_id);
export function otherSupplyChoices(data,original=null) {
  const used=original?usedSupplyIds(data,original.id):[];
  return (data.vials??[]).filter(v=>v.type==='Other'&&(v.active||used.includes(v.id)));
}
export function preferredOtherSupplies(data,medication,now=Date.now()) {
  const last=data.jabs.filter(j=>medicationOf(j)===medication&&Date.parse(j.occurred_at)<=now).sort(chronological).at(-1);
  const used=last?usedSupplyIds(data,last.id):[];
  return otherSupplyChoices(data).filter(v=>used.includes(v.id)).map(v=>v.id);
}
function supplyJabs(supply,data,now) {
  const ids=new Set((data.jab_supply_uses??[]).filter(use=>use.supply_id===supply.id).map(use=>use.jab_id));
  return data.jabs.filter(j=>(supply.type==='Other'?ids.has(j.id):j.vial_id===supply.id)&&Date.parse(j.occurred_at)<=now).sort(chronological);
}
export function otherSupplyFacts(supply,data,now=Date.now()) {
  const linked=supplyJabs(supply,data,now),firstUsed=supply.first_used_override??(linked[0]?localDate(Date.parse(linked[0].occurred_at),data.settings.timezone):null);
  return {used:linked.length,piecesLeft:supply.pieces-linked.length,firstUsed,daysUsed:firstUsed?dateDistance(firstUsed,localDate(now,data.settings.timezone)):null};
}
function supplyStarted(vial,data,now) {
  const first=[...data.jabs].filter(j=>j.vial_id===vial.id&&Date.parse(j.occurred_at)<=now).sort(chronological)[0];
  return vial.first_used_override??(first?localDate(Date.parse(first.occurred_at),data.settings.timezone):'');
}
export function preferredVial(data, medication, now=Date.now()) {
  // A CagriSema or Glemway supply whose pens are all used is not offered first.
  const active=compatibleSupplies(data,medication).filter(v=>v.pens==null||penFacts(v,data,now).pensLeft>0);
  const last=[...data.jabs].filter(j=>Date.parse(j.occurred_at)<=now).sort(chronological).reverse().find(j=>medicationOf(j)===medication && active.some(v=>v.id===j.vial_id));
  if(last)return last.vial_id;
  // Unknown start dates sort after known dates; IDs make equal dates stable.
  return [...active].sort((a,b)=>supplyStarted(b,data,now).localeCompare(supplyStarted(a,data,now))||a.id.localeCompare(b.id))[0]?.id??null;
}
// dose-pens-1 (Glemway/CagriSema step 10): a CagriSema or Glemway supply (0041: pens and mg_per_pen) counts pens, never an
// amount. Each linked dose used one pen; pens left are the rest. A planned dose of the same product at the pen's strength
// is forecast to use one, but only a logged dose uses a pen. Its price is shown per pen. No fluid, priming or partial pen.
export function penFacts(vial,data,now=Date.now()) {
  const linked=data.jabs.filter(j=>j.vial_id===vial.id && Date.parse(j.occurred_at)<=now).sort(chronological),medication=medicationOf(vial);
  const used=linked.length,pensLeft=Math.max(0,vial.pens-used);
  const firstUsed=vial.first_used_override??(linked[0]?localDate(Date.parse(linked[0].occurred_at),data.settings.timezone):null);
  const planned=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>sameProduct(data,o.medication_id,medication)&&o.status==='planned'&&o.at!=null&&o.dose===vial.mg_per_pen);
  let left=pensLeft,until=null,uncovered=null;
  for(const o of planned){if(!left){uncovered=o;break;}left--;until=o.at;}
  return {pens:vial.pens,pensLeft,used,perPen:vial.mg_per_pen,penPrice:vial.price&&!data.view_context?Number(vial.price)/vial.pens:null,
    firstUsed,daysUsed:firstUsed?dateDistance(firstUsed,localDate(now,data.settings.timezone)):null,until,uncovered,plannedCount:planned.length};
}
export function vialFacts(vial, data, now=Date.now()) {
  if(vial.pens!=null)return penFacts(vial,data,now);
  const linked=data.jabs.filter(j=>j.vial_id===vial.id && Date.parse(j.occurred_at)<=now).sort(chronological);
  const pack=vial.type==='Pack',used=linked.reduce((sum,j)=>sum+j.dose,0),mg=Math.max(0,supplyTotal(vial)-used),strength=pack?null:supplyTotal(vial)/vial.total_ml;
  const last=data.jabs.filter(j=>medicationOf(j)===medicationOf(vial) && Date.parse(j.occurred_at)<=now).sort(chronological).at(-1);
  const firstUsed=vial.first_used_override??(linked[0]?localDate(Date.parse(linked[0].occurred_at),data.settings.timezone):null);
  const planned=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.medication_id===medicationOf(vial) && o.status==='planned' && o.at!=null);
  let remaining=mg,until=null,uncovered=null;
  for(const o of planned) { if(o.dose>remaining+1e-10){uncovered=o;break;}remaining=Math.max(0,remaining-o.dose);until=o.at; }
  const priceBasis = vial.price && !data.view_context ? linked.at(-1)?.dose ?? last?.dose ?? planned[0]?.dose
    ?? nextPlannedOccurrence(data,medicationOf(vial),now+UPCOMING_DAYS*DAY)?.dose ?? null : null;
  return {priceBasis,strength,used,mg,ml:pack?null:mg/strength,tablets:pack?mg/vial.mg_per_tablet:null,lastDose:last?.dose??null,dosesLeft:last?Math.floor(mg/last.dose+1e-10):null,
    firstUsed,daysUsed:firstUsed?dateDistance(firstUsed,localDate(now,data.settings.timezone)):null,until,uncovered,plannedCount:planned.length};
}
