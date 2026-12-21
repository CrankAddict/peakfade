// Report for a doctor or coach (pdf-report-1): the data behind the printable report. Pure and
// derived on every read from what the app has already loaded; nothing is stored or sent. The
// name and the note typed on the page never reach this module.
import { DAY, sampleSeries, levelAt, sevenDayAverage as levelAverage, summary } from './engine.js';
import { hasLevel, medicationUnit, jabRoute } from './catalog.js';
import { localDate, addDays, dateDistance, validDate, wallInstant, occurrence, occurrences, withLinkedHistory, UPCOMING_DAYS } from './planner.js';
import { matchingJab } from './due.js';
import { weightFacts, weightDate, dayWeights, sevenDayAverage, dailyAverages, firstDoseDate, attributeEffect, medicationOf, productOf, productKeys, productName } from './logs.js';
import { componentsOf, lineName, sameProduct } from './composition.js';
import { withEffectiveWeights } from './daily-metrics.js';
import { checkInDay } from './check-ins.js';
import { RECAP_ROWS, effectKey } from './recap.js';
import { signalContext, localDater, MIN_REASON, SDNN_RULE } from './wellness-signals.js';
import { activePlans } from './planner-ui.js';
import { i18nOf, entryEffect, siteName } from './i18n/labels.js';
import { english } from './i18n/translator.js';

// i18n-3-6: the words this module produces for the page come from the catalog (report.*), in the
// translator of the loaded data. The period's code is what the code compares; its name is only shown.
// REPORT_PERIODS keeps the English names for code and tests that name them.
const PERIOD_KEYS=Object.freeze({'4w':'report.period.weeks4','12w':'report.period.weeks12',first:'report.period.first',custom:'report.period.custom'});
export const REPORT_PERIODS=Object.freeze(Object.entries(PERIOD_KEYS).map(([key,text])=>[key,english.t(text)]));
export const periodName=(key,{t}=english)=>Object.hasOwn(PERIOD_KEYS,key)?t(PERIOD_KEYS[key]):undefined;
const PERIOD_DAYS=Object.freeze({'4w':28,'12w':84});
export const REPORT_MAX_DAYS=3650,NAME_LENGTH=80,NOTE_LENGTH=400;
// From this many days each mark on the timeline is one week instead of one day.
export const WEEKLY_FROM_DAYS=127;
// What the person chose, and where the report was opened from, in memory only (app.js drops it with the rest of the viewed data).
export const newReportState=()=>({period:'4w',from:'',to:'',excluded:new Set(),notes:false,name:'',note:'',origin:'settings'});

// The first instant of a local day; some zones change their clocks at midnight.
export function dayStart(day,zone){
  for(const time of ['00:00','00:30','01:00','01:30','02:00']){const at=wallInstant(day,time,zone);if(at!=null)return at;}
  return Date.parse(day);
}
// Local calendar days in the person's time zone, both ends included, never past today.
// asOf is the moment the report describes: now, or the last moment of an earlier period.
export function reportPeriod(data,{period='4w',from='',to=''}={},now=Date.now()){
  const zone=data.settings.timezone,today=localDate(now,zone),i18n=i18nOf(data),{t}=i18n,label=periodName(period,i18n);
  const problem=error=>({key:period,label,error});
  if(!Object.hasOwn(PERIOD_KEYS,period))return problem(t('report.error.period'));
  if(period==='custom'){
    if(!validDate(from)||!validDate(to))return problem(t('report.error.dates'));
    if(from>to)return problem(t('report.error.order'));
    if(from>today)return problem(t('report.error.future'));
    if(to>today)to=today;
    if(dateDistance(from,to)>=REPORT_MAX_DAYS)return problem(t('report.error.tooLong'));
  }else{
    to=today;
    if(period==='first'){
      from=firstDoseDate((data.jabs??[]).filter(j=>Date.parse(j.occurred_at)<=now),zone);
      if(!from)return problem(t('report.error.noDoses'));
      const earliest=addDays(today,1-REPORT_MAX_DAYS);if(from<earliest)from=earliest;
    }else from=addDays(today,1-PERIOD_DAYS[period]);
  }
  const days=[];for(let day=from;day<=to;day=addDays(day,1))days.push(day);
  const start=dayStart(from,zone),end=dayStart(addDays(to,1),zone),current=to===today;
  return {key:period,label,from,to,days,today,zone,start,end,current,asOf:current?now:end-1,now,error:''};
}
const median=values=>{const s=[...values].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};
// The median of the latest four gaps in days between dose days (null with one dose day), as
// the Body status dose context uses it: doses less than 2 days apart have no "days after a dose".
export function doseGap(days){
  const dates=[...new Set(days)].slice(-5);
  return dates.length<2?null:median(dates.slice(1).map((day,i)=>dateDistance(dates[i],day)));
}
const choiceName=(data,id)=>data.choices?.find(m=>m.id===id)?.name;
// A dose taken by mouth has no site.
const doseSite=(data,jab)=>{const oral=jabRoute(data,jab)==='By mouth';return {oral,site:oral?'':siteName(data.sites?.find(s=>s.id===jab.site_id),i18nOf(data))??''};};

// Planned doses of the period that were skipped, moved or not logged. A slot that an unlinked
// dose matches under the app's own rule (due-match-1) counts as taken, whatever its age.
function plannedRows(data,period,dateOf){
  const overrides=data.occurrence_overrides??[],plans=new Map(withLinkedHistory(data.plans??[],overrides).map(p=>[p.id,p]));
  const inPeriod=day=>day>=period.from&&day<=period.to,slots=new Map(),rows=[],jabs=new Map((data.jabs??[]).map(j=>[j.id,j]));
  for(const o of occurrences(data,period.start,period.end-1))if(o.status!=='done'&&o.at!=null)slots.set(o.id,o);
  for(const v of overrides){
    if(!v.scheduled_at||!inPeriod(v.original_date))continue;
    const plan=plans.get(v.plan_id),o=plan&&occurrence(plan,v.original_date,overrides);
    if(!o||o.at==null)continue;
    // Moved out of this period and taken there: this period still shows that it was moved.
    if(v.status==='done'&&jabs.has(v.logged_jab_id)&&!inPeriod(dateOf(Date.parse(jabs.get(v.logged_jab_id).occurred_at))))slots.set(o.id,{...o,movedAway:true});
    else if(v.status==='planned'&&v.logged_jab_id==null)slots.set(o.id,o);
  }
  for(const o of slots.values()){
    const day=dateOf(o.at),base={key:productOf(data,o),medication_id:o.medication_id,dose:o.dose,unit:medicationUnit(data,o),site:'',at:o.at,day,movedFrom:o.moved?o.original_date:null};
    if(o.status==='skipped'){if(inPeriod(day))rows.push({...base,kind:'skipped'});}
    else if(o.movedAway||o.moved&&o.at>period.asOf){if(inPeriod(o.original_date))rows.push({...base,kind:'moved',day:o.original_date,at:o.original_at??dayStart(o.original_date,period.zone),movedTo:o.at});}
    else if(o.at<=period.asOf&&inPeriod(day)&&!matchingJab(data,o,Math.min(period.now,o.at+6*DAY)))rows.push({...base,kind:'missed'});
  }
  return rows;
}
// Runs of the same amount, from the first dose the app has.
export function amountRuns(doses,to){
  const steps=[];
  for(const d of doses){
    const last=steps.at(-1);
    if(last&&last.dose===d.jab.dose&&last.unit===d.unit)last.doses.push(d);
    else steps.push({dose:d.jab.dose,unit:d.unit,doses:[d]});
  }
  return steps.map((step,i)=>({...step,from:step.doses[0].day,firstAt:step.doses[0].at,lastAt:step.doses.at(-1).at,
    to:i<steps.length-1?[addDays(steps[i+1].doses[0].day,-1),step.doses[0].day].sort()[1]:to,endAt:steps[i+1]?.doses[0].at??null}));
}
// --- Grouped doses (round 4) ---
// The longest regular gap in days of the plan(s) in force for this medicine (a product key, logs.js productOf) at that moment, or null.
export function planSpacing(plans,key,day,at,data){
  const spans=plans.filter(p=>productOf(data,p)===key&&p.start_date<=day&&(!p.end_date||p.end_date>=day)&&
    (!p.valid_from_at||Date.parse(p.valid_from_at)<=at)&&(!p.valid_until_at||Date.parse(p.valid_until_at)>at)).map(p=>{
    if(p.rule==='interval')return p.interval_days;
    if(p.rule!=='weekdays'||!p.weekdays?.length)return null;
    const days=[...p.weekdays].sort((a,b)=>a-b);
    return Math.max(...days.map((d,i)=>i?d-days[i-1]:d+7-days.at(-1)));
  }).filter(n=>n!=null);
  return spans.length?Math.min(...spans):null;
}
// Days over the usual interval that are not late yet: none for a daily medicine, one for a longer interval.
const slack=usual=>usual<2?0:1;
const isLate=(gap,usual)=>usual!=null&&gap>usual+slack(usual);
// Without a plan the usual interval is the median of up to seven gaps before this one, or after it
// where those are longer: where the interval itself changes, neither of the two is late.
const NEAR_GAPS=7;
const usualGap=(gaps,i)=>{const sides=[gaps.slice(Math.max(0,i-NEAR_GAPS),i),gaps.slice(i+1,i+1+NEAR_GAPS)].filter(side=>side.length).map(median);return sides.length?Math.max(...sides):null;};
// The interval itself changed here, for example from weekly to daily: up to five gaps before this
// one and from this one on are each steady (two in three at their median, a day off from 5 days
// on), and they, this gap and the one before differ by 40% or more.
function intervalChanged(gaps,i){
  const before=gaps.slice(Math.max(0,i-5),i),after=gaps.slice(i,i+5);if(before.length<2||after.length<2)return false;
  const a=median(before),b=median(after),differ=(x,y)=>Math.max(x,y)>=1.4*Math.min(x,y),near=(gap,m)=>Math.abs(gap-m)<=(m<5?0:1);
  const steady=(list,m)=>3*list.filter(gap=>near(gap,m)).length>=2*list.length;
  return differ(a,b)&&differ(gaps[i],a)&&differ(gaps[i-1],b)&&near(gaps[i-1],a)&&near(gaps[i],b)&&steady(before,a)&&steady(after,b);
}
// The period's doses in lines a reader can follow. Consecutive doses of one medicine and amount
// share a line. A new line starts at another medicine or amount, at a planned dose that was
// skipped, moved or not logged, at a late dose, and where the interval changes. Consecutive
// skipped or not logged doses share a line in the same way. Medicine by medicine, oldest first.
export function doseGroups(data,period,meds,rows){
  const groups=[];
  for(const med of meds){
    const days=[...new Set(med.all.map(d=>d.day))],gaps=days.slice(1).map((day,i)=>dateDistance(days[i],day)),own=[];
    const spacing=(day,at)=>planSpacing(data.plans??[],med.key,day,at,data);
    let last=null;
    for(const row of rows.filter(r=>r.key===med.key)){
      const i=row.kind==='taken'&&row.day!==last?days.indexOf(row.day)-1:-1,gap=i>=0?gaps[i]:null;
      // Calendar days, as everywhere in the app; a dose just past midnight is not a day late.
      const usual=gap==null?null:spacing(row.day,row.at)??usualGap(gaps,i),elapsed=gap==null?0:row.at-med.all.findLast(d=>d.day===days[i]).at;
      const late=gap!=null&&isLate(gap,usual)&&elapsed>(usual+slack(usual)+.5)*DAY,group=own.at(-1);
      // dose-reports-1: CagriSema and Glemway rows of one amount share a line (composition.js sameProduct); other brands never do.
      const joins=group&&group.kind===row.kind&&sameProduct(data,group.medication_id,row.medication_id)&&group.dose===row.dose&&group.unit===row.unit&&
        (row.kind==='taken'?!late&&!(gap!=null&&intervalChanged(gaps,i)):row.kind!=='moved'&&!row.movedFrom&&!group.rows[0].movedFrom);
      if(joins)group.rows.push(row);
      else own.push({key:med.key,label:med.label,parts:med.parts?.length??1,kind:row.kind,medication_id:row.medication_id,dose:row.dose,unit:row.unit,rows:[row],after:late?gap:null,open:null});
      if(row.kind==='taken')last=row.day;
    }
    // The last doses: nothing taken or planned after them, for longer than usual.
    const end=own.at(-1);
    if(end?.kind==='taken'){
      const since=dateDistance(days.at(-1),period.to);
      if(isLate(since,spacing(period.to,period.asOf)??(gaps.length?median(gaps.slice(-3)):null)))end.open=since;
    }
    groups.push(...own);
  }
  return groups.map(group=>{const days=[...new Set(group.rows.map(row=>row.day))];return {...group,days,from:days[0],to:days.at(-1),gaps:days.slice(1).map((day,i)=>dateDistance(days[i],day))};});
}
// Weight during a step: from the last weigh-in in the 7 days up to its first dose (otherwise
// the first one during it) to the last one during it. Null without two different days.
function stepWeight(byDay,step){
  const days=[...byDay.keys()].sort(),first=days.findLast(d=>d<=step.from&&d>=addDays(step.from,-7))??days.find(d=>d>step.from&&d<=step.to);
  const last=days.findLast(d=>d<=step.to&&d>=step.from);
  return first&&last&&last>first?byDay.get(last).kg-byDay.get(first).kg:null;
}
function levelModel(med,period){
  const s=med.substance;if(!hasLevel(s)||!med.all.length)return null;
  const jabs=med.all.map(d=>({...d.jab,at:d.at,substance:med.key})),end=Math.max(period.asOf,period.start+60000),first=jabs[0].at;
  const times=new Set(sampleSeries(jabs,[s],period.start,end,period.days.length>100?721:361).map(row=>row.time));
  for(const j of jabs)for(const t of [j.at,j.at+s.tmax*3600000])if(t>period.start&&t<end)times.add(t);
  const points=[...times].sort((a,b)=>a-b).filter(t=>t>=first).map(time=>({time,level:levelAt(jabs,med.key,time,s)}));
  if(!points.length)return null;
  const stat=summary(jabs,med.key,period.asOf,s);
  return {key:med.key,label:med.label,substance:s,unit:med.unit,jabs,points,end,level:stat.level,percent:stat.percent,average:levelAverage(jabs,med.key,period.asOf,s),
    highest:Math.max(...points.map(p=>p.level)),lowest:Math.min(...points.map(p=>p.level))};
}
// dose-reports-1: the level lines. Each medicine of one substance has its own line, as before. CagriSema or Glemway has one
// line per substance, and a substance it shares with another chosen medicine (semaglutide after a switch from Wegovy) is one
// line from both, named as the graph names it (composition.js lineName, "Semaglutide (CagriSema)"). Never a sum of substances.
function levelLines(data,meds){
  if(!meds.some(med=>med.parts.length>1))return meds;
  const lines=new Map();
  for(const med of meds)for(const id of med.parts){
    if(!lines.has(id))lines.set(id,{key:id,meds:[],all:[]});
    const line=lines.get(id);line.meds.push(med);line.all.push(...med.all);
  }
  return [...lines.values()].map(line=>{
    if(line.meds.length===1&&line.meds[0].parts.length===1)return line.meds[0];
    const substance=data.substances?.find(s=>s.id===line.key),all=line.all.sort((a,b)=>a.at-b.at||String(a.jab.id).localeCompare(String(b.jab.id)));
    return {key:line.key,label:substance?lineName(data,substance,[...new Set(all.map(d=>medicationOf(d.jab)))]):line.meds[0].label,substance,unit:line.meds[0].unit,all};
  });
}
function effectsModel(data,period,meds,dateOf){
  // dose-reports-1: a side effect is attributed to products (logs.js productOf), never to one substance of a combination.
  const list=new Map(),jabs=meds.filter(m=>m.gap!=null&&m.gap>=2).flatMap(m=>m.all.map(d=>d.jab)),keyOf=productKeys(data,jabs);
  for(const entry of data.side_effects??[]){
    const at=Date.parse(entry.occurred_at);if(!Number.isFinite(at)||at>period.asOf)continue;
    const day=dateOf(at);if(day<period.from||day>period.to)continue;
    const key=effectKey(entry);
    if(!list.has(key))list.set(key,{key,label:entryEffect(data,entry)??i18nOf(data).t('report.entry.sideEffect'),days:new Map(),after:new Map()});
    const row=list.get(key),severity=[1,2,3].includes(entry.severity)?entry.severity:0;
    row.days.set(day,Math.max(row.days.get(day)??0,severity));
    for(const a of attributeEffect(entry,jabs,period.zone,keyOf)){
      if(!row.after.has(a.substance))row.after.set(a.substance,new Map());
      const counts=row.after.get(a.substance);if(!counts.has(a.day))counts.set(a.day,new Set());counts.get(a.day).add(day);
    }
  }
  const rows=[...list.values()].map(row=>({...row,strongest:Math.max(...row.days.values()),
    after:[...row.after].map(([key,counts])=>({key,label:meds.find(m=>m.key===key)?.label??'',counts:[...counts].map(([day,set])=>[day,set.size]).sort((a,b)=>a[0]-b[0])}))}))
    .sort((a,b)=>b.days.size-a.days.size||a.label.localeCompare(b.label));
  if(!rows.length)return null;
  // The last 4 weeks of the period (all of a shorter one) for the summary.
  const since=[addDays(period.to,-27),period.from].sort()[1];
  const recent=rows.map(row=>({label:row.label,days:[...row.days.keys()].filter(day=>day>=since).length})).filter(row=>row.days).sort((a,b)=>b.days-a.days||a.label.localeCompare(b.label));
  return {rows,days:new Set(rows.flatMap(row=>[...row.days.keys()])),recentDays:new Set(rows.flatMap(row=>[...row.days.keys()].filter(day=>day>=since))).size,recent};
}
// Days per answer, as Recap counts them: a day with two different answers counts in both.
function feelingsModel(data,period){
  const days=new Map();
  for(const entry of data.check_ins??[]){
    const at=entry.time_not_set?null:Date.parse(entry.occurred_at);
    if(at!=null&&!(at<=period.asOf))continue;
    const day=checkInDay(entry,period.zone);if(!(day>=period.from&&day<=period.to))continue;
    if(!days.has(day))days.set(day,[]);days.get(day).push(entry);
  }
  return RECAP_ROWS.map(row=>{
    const recorded=[...days.values()].filter(list=>list.some(entry=>row.values.includes(entry[row.key]))).length;
    return {key:row.key,label:row.label,recorded,counts:row.values.map((value,i)=>({phrase:row.phrases[i],days:[...days.values()].filter(list=>list.some(entry=>entry[row.key]===value)).length}))};
  }).filter(row=>row.recorded);
}
// HRV, resting heart rate and sleep from the same signals as Body status. RMSSD and SDNN stay apart.
export const usableSignal=signal=>!!signal&&typeof signal.value==='number'&&(signal.status!=='unavailable'||signal.reason===MIN_REASON);
const BODY_METRICS=Object.freeze([['hrv','RMSSD'],['hrv','SDNN'],['resting_hr',null],['sleep_hours',null]]);
function bodyModel(data,period){
  const signals=signalContext(data,{now:period.asOf});
  if(!signals.rows.some(row=>row.local_date>=period.from&&row.local_date<=period.to))return null;
  const days=period.days.map(day=>({day,signals:signals.day(day)}));
  const metrics=BODY_METRICS.map(([metric,type])=>{
    const points=days.filter(({signals:s})=>usableSignal(s[metric])&&(type===null||s[metric].hrv_type===type)).map(({day,signals:s})=>({day,value:s[metric].value,status:s[metric].status,
      normal:metric!=='sleep_hours'&&s[metric].reason!==MIN_REASON?s[metric].baseline_7d:null,signal:s[metric]}));
    if(!points.length)return null;
    const values=points.map(p=>p.value);
    return {metric,type,points,count:points.length,mean:values.reduce((a,b)=>a+b,0)/values.length,min:Math.min(...values),max:Math.max(...values),latest:points.at(-1),
      off:points.filter(p=>p.status==='amber').length,far:points.filter(p=>p.status==='red').length};
  }).filter(Boolean);
  if(!metrics.length)return null;
  const counts={good:0,watch:0,strain:0,pending:0};
  for(const {signals:s} of days){if(s.body_status.level)counts[s.body_status.level]++;else if(s.body_status.status==='pending')counts.pending++;}
  const latest=days.findLast(({signals:s})=>['hrv','resting_hr','sleep_hours'].some(metric=>usableSignal(s[metric])));
  return {metrics,counts,latest,sdnn:metrics.some(m=>m.points.some(p=>p.signal.rule===SDNN_RULE)),sources:metrics.flatMap(m=>m.points.map(p=>p.signal))};
}
function weightModel(data,period){
  const weights=data.weights??[],zone=period.zone,byDay=dayWeights(weights,zone,'',period.to);
  const days=[...byDay.keys()].filter(day=>day>=period.from).sort();
  if(!days.length)return null;
  const facts=weightFacts(weights,period.asOf,zone,data.settings,firstDoseDate(data.jabs,zone)),first=byDay.get(days[0]),last=byDay.get(days.at(-1));
  const anchorDays=facts.fourWeeks==null?0:dateDistance(weightDate(facts.anchor,zone),weightDate(facts.last,zone));
  const points=days.map(day=>({day,kg:byDay.get(day).kg}));
  // One weight per day (its latest weigh-in) and the app's own 7-day averages. The averages use
  // the days before the period too, so they equal the ones on the Weight page.
  return {facts,days,points,first:{day:days[0],kg:first.kg},last:{day:days.at(-1),kg:last.kg},change:days.length>1?last.kg-first.kg:null,
    percent:days.length>1?(last.kg-first.kg)/first.kg*100:null,perWeek:anchorDays?facts.fourWeeks/(anchorDays/7):null,
    average:sevenDayAverage(byDay,period.to),averages:dailyAverages(weights,zone).filter(a=>a.day>=period.from&&a.day<=period.to),byDay,
    sources:[...days.map(day=>byDay.get(day)),facts.first,facts.last,facts.anchor].filter(Boolean)};
}
function notesModel(data,period,meds,dateOf){
  const keys=new Set(meds.map(m=>m.key)),rows=[],{t}=i18nOf(data),add=(day,at,title,text,dose={})=>{if(text?.trim()&&day>=period.from&&day<=period.to&&(at==null||at<=period.asOf))rows.push({day,at,title,text,...dose});};
  // A dose's note names its amount and site, which its grouped line only counts.
  for(const jab of data.jabs??[]){const at=Date.parse(jab.occurred_at);if(Number.isFinite(at)&&keys.has(productOf(data,jab)))add(dateOf(at),at,choiceName(data,medicationOf(jab))??t('report.entry.dose'),jab.notes,{dose:jab.dose,unit:medicationUnit(data,jab),parts:componentsOf(data,jab).length,...doseSite(data,jab)});}
  for(const w of data.weights??[])add(weightDate(w,period.zone),w.date_only?null:Date.parse(w.occurred_at),t('report.entry.weight'),w.notes);
  for(const entry of data.side_effects??[]){const at=Date.parse(entry.occurred_at);if(Number.isFinite(at))add(dateOf(at),at,entryEffect(data,entry)??t('report.entry.sideEffect'),entry.notes);}
  return rows.sort((a,b)=>a.day.localeCompare(b.day)||(a.at??0)-(b.at??0)||a.title.localeCompare(b.title));
}
// Everything one report shows. A part without data in the period is null or empty.
export function reportModel(data,options={},now=Date.now()){
  const period=reportPeriod(data,options,now),i18n=i18nOf(data);
  // A refusal carries the translator too, so the page around it speaks the viewer's language.
  if(period.error)return {period,error:period.error,choices:[],i18n};
  data=withEffectiveWeights(data);
  const dateOf=localDater(period.zone),inPeriod=day=>day>=period.from&&day<=period.to;
  // dose-reports-1 (Glemway/CagriSema step 7): one entry per injection, keyed by its product (logs.js productOf). A product of one
  // substance is its substance, so Wegovy and Ozempic stay one medicine as before; CagriSema and Glemway are one product,
  // apart from Wegovy also at the same numeric dose. Never one entry per substance and never a summed amount.
  const doses=(data.jabs??[]).map(jab=>({jab,at:Date.parse(jab.occurred_at),key:productOf(data,jab)})).filter(d=>d.key&&Number.isFinite(d.at)&&d.at<=period.asOf)
    .map(d=>({...d,day:dateOf(d.at),unit:medicationUnit(data,d.jab)})).sort((a,b)=>a.at-b.at||String(a.jab.id).localeCompare(String(b.jab.id)));
  const planned=plannedRows(data,period,dateOf),moved=new Map((data.occurrence_overrides??[]).filter(o=>o.status==='done'&&o.logged_jab_id&&o.scheduled_at).map(o=>[o.logged_jab_id,o.original_date]));
  const taken=doses.filter(d=>inPeriod(d.day)).map(d=>({kind:'taken',key:d.key,medication_id:medicationOf(d.jab),dose:d.jab.dose,unit:d.unit,at:d.at,day:d.day,
    ...doseSite(data,d.jab),movedFrom:moved.get(d.jab.id)??null,noted:options.notes===true&&!!d.jab.notes?.trim()}));
  const keys=[...new Set([...taken,...planned].map(row=>row.key))].filter(Boolean);
  // A product's substances: one for a product of one substance (its key), two for CagriSema or Glemway.
  const partsOf=new Map([...taken,...planned].map(row=>[row.key,componentsOf(data,{medication_id:row.medication_id})]));
  const label=key=>{
    const names=[...new Set([...taken,...planned].filter(row=>row.key===key).map(row=>choiceName(data,row.medication_id)).filter(Boolean))];
    // CagriSema and Glemway rows together: the drug name, as a substance's name names Wegovy and Ozempic together.
    return names.length===1?names[0]:data.substances?.find(s=>s.id===key)?.name??(partsOf.get(key)?.length>1?productName(data,key):undefined)??names[0]??i18n.t('report.entry.medicine');
  };
  const excluded=options.excluded??new Set(),choices=keys.map(key=>({key,label:label(key),selected:!excluded.has(key)})).sort((a,b)=>a.label.localeCompare(b.label,'en'));
  const upcoming=period.current?occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned'&&o.at!=null&&o.at>=now):[];
  const byDayAll=dayWeights(data.weights??[],period.zone,'',period.to),effectDays=new Set((data.side_effects??[]).map(entry=>Date.parse(entry.occurred_at)).filter(at=>at<=period.asOf).map(dateOf));
  const meds=choices.filter(c=>c.selected).map(({key,label})=>{
    const all=doses.filter(d=>d.key===key),substance=data.substances?.find(s=>s.id===key),last=all.at(-1)??null,first=taken.find(row=>row.key===key)??planned.find(row=>row.key===key);
    // parts: the product's substances; a combination's are named under it (ingredients) and each has a level line.
    const parts=partsOf.get(key)?.length>1?partsOf.get(key):[key],ingredients=parts.length>1?parts.map(id=>data.substances?.find(s=>s.id===id)?.name??id):null;
    const steps=amountRuns(all,period.to).map(step=>({...step,key,label,parts:parts.length,inPeriod:step.doses.some(d=>inPeriod(d.day)),weight:stepWeight(byDayAll,step),effectDays:[...effectDays].filter(day=>day>=step.from&&day<=step.to).length}));
    return {key,label,substance,parts,ingredients,all,last,steps,step:steps.at(-1)??null,unit:last?.unit??first.unit,gap:doseGap(all.map(d=>d.day)),
      route:data.choices?.find(m=>m.id===first.medication_id)?.route??substance?.route??'Injection',next:upcoming.find(o=>productOf(data,o)===key)??null,
      plans:period.current?activePlans(data,now).filter(p=>productOf(data,p)===key):[]};
  });
  const selected=new Set(meds.map(m=>m.key)),rows=[...taken,...planned].filter(row=>selected.has(row.key)).sort((a,b)=>a.at-b.at||a.kind.localeCompare(b.kind));
  const count=kind=>rows.filter(row=>row.kind===kind).length;
  const weight=weightModel(data,period),body=bodyModel(data,period),effects=effectsModel(data,period,meds,dateOf),feelings=feelingsModel(data,period);
  const levels=levelLines(data,meds).map(med=>levelModel(med,period)).filter(Boolean),notes=options.notes?notesModel(data,period,meds,dateOf):[];
  return {period,error:'',i18n,choices,meds,rows,groups:doseGroups(data,period,meds,rows),counts:{taken:count('taken'),skipped:count('skipped'),missed:count('missed'),moved:rows.filter(row=>row.kind==='moved'||row.kind==='taken'&&row.movedFrom).length},
    steps:meds.flatMap(m=>m.steps.filter(step=>step.inPeriod)),levels,weight,effects,feelings,body,notes,
    sources:[...(weight?.sources??[]),...(body?.sources??[])],empty:!rows.length&&!weight&&!effects&&!feelings.length&&!body};
}
