// Report for a doctor or coach (pdf-report-1): the page, its options and the printable sheet.
// The browser's own print window makes the PDF; no library and no request is involved. The name
// and the note typed here live in this page's memory only.
import { mg, keepMg, escapeHTML as e, amountWithUnit } from './chart.js';
import { levelText } from './catalog.js';
import { BRAND } from './brand.js';
import { DAY } from './engine.js';
import { formatClock, localParts, dateFormat, numberFormat, listFormat } from './time.js';
import { english } from './i18n/translator.js';
import { routeLabel, severityLabel } from './i18n/labels.js';
import { addDays, dateDistance, localDate, validDate } from './planner.js';
import { kgToUnit } from './logs.js';
import { formatWeightChange } from './logs-ui.js';
import { recapDate } from './recap.js';
import { readableZone, shortZone } from './entry-time.js';
import { sleepText, bodyStatusText, SDNN_SIGNAL_NOTE } from './metric-ui.js';
import { BODY_STATUS_NAME } from './wellness-signals.js';
import { METRIC_LABELS } from './daily-metrics.js';
import { valueSources, titleLines } from './intervals-ui.js';
import { reportModel, usableSignal, newReportState, REPORT_PERIODS, NAME_LENGTH, NOTE_LENGTH, WEEKLY_FROM_DAYS } from './report.js';
export { newReportState, reportModel };

export const REPORT_NAME='Report for your doctor or coach';
export const REPORT_FOOTER='Estimates from published half-life values, not measured blood levels. Not medical advice.';
export const REPORT_MADE='Made with Peakfade, peakfade.com';
export const PRIVATE_FIELDS='The name and note stay on this page. Peakfade never saves or sends them, and they are gone when you reload or close the app.';
export const NOTES_HELP='Notes may be private, so the report leaves them out unless you tick this.';
export const GROUPS_NOTE='Doses of the same medicine and amount in a row share one line. A new line starts when the medicine, the amount or the interval changes, when a planned dose was skipped, moved or not logged, and when a dose came later than usual.';
// 386a: the app has no word "step" for a dose amount, so the report has none either.
export const STEPS_NOTE='An amount that began before this period is shown from its first dose.';
export const STEPS_WEIGHT='Weight change is measured on its own for each amount, between the weigh-ins nearest its start and end, so the changes do not add up to the total.';
export const STEPS_EFFECTS='Side-effect days are all days with a logged side effect while this amount was in use.';
export const LEVEL_NOTE='Estimate, not a measured blood level.';
export const BODY_NOTE="HRV and resting heart rate are compared with the person's own 7-day normal (at least 3 values), sleep with 7 and 5 hours. Body status combines them as Section 11 does: Good, Watch or Strain.";
// The timeline is drawn at two widths and CSS shows one: print and wide screens, or phones.
export const WIDE=700,NARROW=320;

const number=value=>numberFormat({maximumFractionDigits:3}).format(Number(value.toFixed(3)));
const doseText=(amount,unit)=>mg(number(amount),unit);
const shortDay=day=>dateFormat({timeZone:'UTC',day:'numeric',month:'short'}).format(new Date(day+'T12:00:00Z'));
const shortYear=day=>dateFormat({timeZone:'UTC',day:'numeric',month:'short',year:'2-digit'}).format(new Date(day+'T12:00:00Z'));
const weekday=day=>dateFormat({timeZone:'UTC',weekday:'long'}).format(new Date(day+'T12:00:00Z'));
export const rangeText=(from,to)=>from===to?recapDate(from):`${from.slice(0,4)===to.slice(0,4)?shortDay(from):recapDate(from)} to ${recapDate(to)}`;
const weightText=(kg,unit)=>amountWithUnit(kgToUnit(kg,unit).toFixed(1),unit);
const percentText=value=>`${value>0?'+':''}${Number(value.toFixed(1))===0?'0.0':value.toFixed(1)}%`;
const i18nFor=model=>model.i18n??english;
const spanText=(days,{tn})=>days<14?tn('counts.day',days):tn('counts.week',Math.floor(days/7));
// Every time in the report uses formatClock, as Overview, Plan and All entries do ("7:30 am").
const stamp=(at,settings)=>`${recapDate(localDate(at,settings.timezone))}, ${formatClock(at,settings)}`;
const clockText=(time,settings)=>formatClock(Date.parse(`2000-01-01T${time}:00Z`),{timezone:'UTC',time_format:settings.time_format});
const metricLabel=m=>m.metric==='hrv'?`HRV (${m.type})`:METRIC_LABELS[m.metric];
const metricValue=(metric,value,digits=0)=>metric==='sleep_hours'?sleepText(value):`${Number(value.toFixed(digits))} ${metric==='hrv'?'ms':'bpm'}`;

export const reportHeading=model=>model.meds?.length===1?`${model.meds[0].label} summary`:'Medication summary';
// The page title names the period only, so a saved PDF gets a useful file name without the person's name.
export const reportTitle=model=>model.error?'Report':`Report ${rangeText(model.period.from,model.period.to)}`;

// --- The shared timeline ---
const FONT=11,CHAR=6;
const textWidth=text=>[...text].length*CHAR;
const clip=(text,width)=>{const max=Math.max(3,Math.floor(width/CHAR));return [...text].length>max?[...text].slice(0,max-1).join('').trimEnd()+'…':text;};
function wrapTitle(text,width){
  if(textWidth(text)<=width)return [text];
  const words=text.split(' ');let first=words.shift();
  while(words.length&&textWidth(first+' '+words[0])<=width)first+=' '+words.shift();
  return [clip(first,width),...(words.length?[clip(words.join(' '),width)]:[])];
}
const label=(text,x,y,anchor='start')=>`<text x="${x}" y="${y}" font-size="${FONT}" fill="var(--text)"${anchor==='start'?'':` text-anchor="${anchor}"`}>${e(text)}</text>`;
const line=(x1,y1,x2,y2,extra='stroke="var(--border)" stroke-opacity=".6"')=>`<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" ${extra}/>`;
const dot=(x,y,r,fill='var(--text)',stroke='')=>`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r}" fill="${fill}"${stroke?` stroke="${stroke}" stroke-width="1.3"`:''}/>`;
const diamond=(x,y,r,filled)=>`<path d="M${x.toFixed(2)} ${(y-r).toFixed(2)}l${r} ${r}l${-r} ${r}l${-r} ${-r}z" fill="${filled?'var(--text)':'var(--paper)'}" stroke="var(--text)" stroke-width="1.2"/>`;
const cross=(x,y,r=3)=>`<path d="M${(x-r).toFixed(2)} ${(y-r).toFixed(2)}l${2*r} ${2*r}m0 ${-2*r}l${-2*r} ${2*r}" fill="none" stroke="var(--text)" stroke-width="1.6"/>`;
const square=(x,y,r,filled)=>`<rect x="${(x-r).toFixed(2)}" y="${(y-r).toFixed(2)}" width="${2*r}" height="${2*r}" fill="${filled?'var(--text)':'var(--paper)'}" stroke="var(--text)" stroke-width="1.2"/>`;
const SEVERITY_HEIGHT=[2.5,3.5,7,10.5];
const EFFECT_ROWS=4;
function levelTick(value,unit){return unit==='IU'?String(Math.round(value)):value>=100?value.toFixed(0):value>=10?value.toFixed(1):value.toFixed(2);}
// The row groups of the timeline. On a phone each is its own graph with its part of the key below it.
export const TIMELINE_GROUPS=Object.freeze(['doses','weight','effects','body']);
// A lane's least and greatest height, and its share of the height a printed page has left:
// mainly for HRV, resting heart rate and sleep. Lanes that are not listed keep their height.
const FILL=Object.freeze({level:{share:1,least:28,most:520},weight:{share:1,least:30,most:360},body:{share:5,least:22,most:200}}),LEAST_GAP=4;
// Spreads an amount over lanes by weight, each within its own limit; returns what no lane could take.
function spread(lanes,amount,limit,weight,apply){
  for(let left=amount;;){
    const open=lanes.filter(lane=>limit(lane)>.01),total=open.reduce((sum,lane)=>sum+weight(lane),0),round=left;
    if(left<.5||!open.length)return left;
    for(const lane of open){const part=Math.min(limit(lane),round*weight(lane)/total);apply(lane,part);left-=part;}
  }
}
function fillLanes(lanes,extra){
  const flexible=lanes.filter(lane=>lane.fill),body=flexible.filter(lane=>lane.fill===FILL.body),other=flexible.filter(lane=>lane.fill!==FILL.body),lower=(lane,part)=>{lane.h-=part;};
  if(extra>0)spread(flexible,extra,lane=>lane.fill.most-lane.h,lane=>lane.fill.share,(lane,part)=>{lane.h+=part;});
  else{
    // A crowded page: first the gaps give way, then level and weight, and the body rows last.
    let left=spread(lanes.slice(0,-1),-extra,lane=>lane.gap-LEAST_GAP,()=>1,(lane,part)=>{lane.gap-=part;});
    for(const group of [other,body])left=spread(group,left,lane=>lane.h-lane.fill.least,()=>1,lower);
  }
  for(const lane of lanes){lane.h=Math.floor(lane.h);lane.gap=Math.floor(lane.gap);}
}
// Every lane shares one date axis. Shapes, heights and dashes carry the meaning, so the graph reads
// the same in black and white. Wide, a lane's name stands beside it; narrow (a phone), above it, so
// the plot uses the full width. `only` draws one group; `fill` is the height a printed page has for it.
export function renderTimeline(model,settings,{width=WIDE,only=null,fill=0}={}){
  const {period}=model,n=period.days.length,wide=width>=500,left=wide?112:2,right=width-(wide?8:2),plot=right-left,gutter=left-8;
  const x=time=>left+Math.min(1,Math.max(0,(time-period.start)/(period.end-period.start)))*plot,edge=i=>left+i/n*plot,index=new Map(period.days.map((day,i)=>[day,i]));
  const weekly=n>=WEEKLY_FROM_DAYS,bin=weekly?7:1,bins=Math.ceil(n/bin),center=b=>(edge(b*bin)+edge(Math.min(n,(b+1)*bin)))/2,binOf=day=>Math.floor(index.get(day)/bin);
  // Narrow: the line above a lane for its name, and below a lane with numbers the line for the lower one.
  const head=wide?0:16,foot=wide?0:12;
  const show=group=>!only||only===group,lanes=[],used=new Set(),spoken=[],add=(title,h,draw,{gap=8,foot=0,fill=null,short=title}={})=>lanes.push({title,short,h,draw,gap,foot,fill});
  const titled=(lines,y,h)=>wide?lines.map((text,i)=>label(text,0,(y+h/2+4+(i-(lines.length-1)/2)*13).toFixed(1))).join(''):label(lines[0],left,y-4);
  // Wide, the y numbers sit right-aligned at the top and bottom of the plot, with the lane's name centred
  // beside them. Narrow, they sit above and below the plot, so nothing is drawn over the values.
  const scale=(y,h,top,bottom)=>line(left,y,right,y)+line(left,y+h,right,y+h)+(wide?label(top,left-4,y+8,'end')+label(bottom,left-4,y+h,'end'):label(top,right,y-4,'end')+label(bottom,right,y+h+11,'end'));
  // A narrow lane's name, cut where its upper number begins.
  const named=(name,top,unit='')=>wide?[clip(name+unit,gutter)]:[clip(name,plot-textWidth(top)-8-textWidth(unit))+unit];
  const many=model.meds.length>1;
  if(show('doses'))for(const med of model.meds){
    const rows=model.rows.filter(row=>row.key===med.key&&row.at>=period.start&&row.at<period.end);
    if(!rows.length)continue;
    spoken.push(many?`${med.label} doses`:'doses');
    const bands=med.steps.flatMap((step,i)=>{
      const until=step.endAt??Math.min(period.asOf,step.lastAt+Math.max(1,med.gap??7)*DAY);
      if(until<=period.start||step.firstAt>=period.end)return [];
      const x1=x(step.firstAt),x2=Math.max(x1+2,x(until));
      return [{x1,x2,shade:i%2,text:doseText(step.dose,step.unit),amount:number(step.dose)}];
    }),last=bands.at(-1),fits=(text,band)=>textWidth(text)+8<=band.x2-band.x1;
    // The last band is the current amount, so its label stays: in full, as the amount alone, or (narrow) above the band.
    const inside=band=>fits(band.text,band)?band.text:band===last&&fits(band.amount,band)?band.amount:'';
    const outside=!wide&&last&&!inside(last)?last.text:'',name=many?med.label:'Dose',title=wide?wrapTitle(name,gutter):[clip(name,plot-(outside?textWidth(outside)+10:0))];
    add(title,28,(y,h)=>{
      let out='',shown=0;
      for(const band of bands){
        out+=`<rect x="${band.x1.toFixed(2)}" y="${y}" width="${(band.x2-band.x1).toFixed(2)}" height="16" fill="${band.shade?'var(--future)':'var(--paper)'}" stroke="var(--muted)"/>`;
        if(inside(band)){out+=label(inside(band),(band.x1+4).toFixed(2),y+12);shown++;}
      }
      if(outside){const w=textWidth(outside);out+=label(outside,Math.min(Math.max(last.x2,left+textWidth(title[0])+10+w),right).toFixed(2),y-4,'end');shown++;}
      if(shown)used.add('step');
      const dense=rows.filter(row=>row.kind==='taken').length>130;
      for(const row of rows){
        const at=x(row.at),my=y+h-6;
        if(row.kind==='taken'&&!dense){if(row.movedFrom){used.add('moved');out+=square(at,my,2.8,true);}else{used.add('taken');out+=dot(at,my,2.6);}}
        if(row.kind==='missed'){used.add('missed');out+=dot(at,my,2.8,'var(--paper)','var(--text)');}
        if(row.kind==='skipped'){used.add('skipped');out+=cross(at,my);}
        if(row.kind==='moved'){used.add('moved');out+=square(at,my,2.8,false);}
      }
      if(dense)used.add('dense');
      return out;
    });
  }
  if(show('doses'))for(const level of model.levels){
    const at=Math.min(model.levels.length,3)-1,top=Math.max(level.highest,.01),tick=levelTick(top,level.unit);
    spoken.push(many?`${level.label} estimated level`:'estimated level');
    const title=wide?(many?[clip(level.label,gutter),`level, ${level.unit}`]:[`Est. level, ${level.unit}`]):named(many?level.label:'Estimated',tick,` level, ${level.unit}`);
    add(title,(wide?[84,64,48]:[110,84,72])[at],(y,h)=>{
      used.add('level');
      const sy=value=>y+h-value/top*(h-2),path=level.points.map((p,i)=>`${i?'L':'M'}${x(p.time).toFixed(1)} ${sy(p.level).toFixed(1)}`).join('');
      const first=x(level.points[0].time),last=x(level.points.at(-1).time);
      return scale(y,h,tick,'0')+`<path d="${path}L${last.toFixed(1)} ${y+h}L${first.toFixed(1)} ${y+h}z" fill="var(--series-0)" fill-opacity=".12" stroke="none"/><path d="${path}" fill="none" stroke="var(--series-0)" stroke-width="1.8" stroke-linejoin="round"/>`;
    },{foot,fill:FILL.level,short:wide&&many?[clip(level.label,gutter-34),title[1]]:title});
  }
  if(show('weight')&&model.weight){
    const unit=settings.weight_unit??'kg',points=model.weight.points.map(p=>({day:p.day,value:kgToUnit(p.kg,unit)})),line7=model.weight.averages.map(a=>({day:a.day,value:a.kg==null?null:kgToUnit(a.kg,unit)}));
    const values=[...points.map(p=>p.value),...line7.map(a=>a.value).filter(v=>v!=null)];
    let low=Math.min(...values),high=Math.max(...values);if(high-low<1){const middle=(high+low)/2;low=middle-.5;high=middle+.5;}
    spoken.push('weight');
    add(named('Weight',high.toFixed(1),`, ${unit}`),wide?58:84,(y,h)=>{
      used.add('weight');
      const sy=value=>y+3+(high-value)/(high-low)*(h-6),cx=day=>(edge(index.get(day))+edge(index.get(day)+1))/2,runs=[[]];
      for(const a of line7){if(a.value==null){if(runs.at(-1).length)runs.push([]);continue;}runs.at(-1).push(`${cx(a.day).toFixed(1)} ${sy(a.value).toFixed(1)}`);}
      const average=runs.filter(r=>r.length).map(r=>`M${r.join('L')}${r.length===1?'l0 0':''}`).join('');
      if(average)used.add('average');
      return scale(y,h,high.toFixed(1),low.toFixed(1))+points.map(p=>dot(cx(p.day),sy(p.value),n>120?1.3:2,'var(--muted)')).join('')+(average?`<path d="${average}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`:'');
    },{foot,fill:FILL.weight});
  }
  if(show('effects')&&model.effects){
    spoken.push('side effects');
    for(const [i,row] of model.effects.rows.slice(0,EFFECT_ROWS).entries())add([clip(row.label,wide?gutter:plot)],12,(y,h)=>{
      const worst=new Map();for(const [day,severity] of row.days){const b=binOf(day);worst.set(b,Math.max(worst.get(b)??0,severity));}
      return line(left,y+h,right,y+h)+[...worst].map(([b,severity])=>{
        used.add('severity'+severity);
        const x1=edge(b*bin),w=Math.max(2,edge(Math.min(n,(b+1)*bin))-x1-1),tall=SEVERITY_HEIGHT[severity];
        return `<rect x="${(x1+.5).toFixed(2)}" y="${(y+h-tall).toFixed(2)}" width="${w.toFixed(2)}" height="${tall}" fill="${severity?'var(--text)':'var(--muted)'}"/>`;
      }).join('');
    },{gap:i===Math.min(EFFECT_ROWS,model.effects.rows.length)-1?8:3});
    if(model.effects.rows.length>EFFECT_ROWS)used.add('more');
  }
  if(show('body')&&model.body)for(const m of model.body.metrics){
    let points=m.points.map(p=>({b:binOf(p.day),...p}));
    if(weekly){
      const groups=new Map();for(const p of points){if(!groups.has(p.b))groups.set(p.b,[]);groups.get(p.b).push(p.value);}
      points=[...groups].map(([b,values])=>({b,value:values.reduce((a,c)=>a+c,0)/values.length,status:'green',normal:null}));
    }
    const normals=points.map(p=>p.normal).filter(v=>v!=null),values=[...points.map(p=>p.value),...normals];
    let low=Math.min(...values),high=Math.max(...values);if(high-low<1){const middle=(high+low)/2;low=middle-.5;high=middle+.5;}
    const tick=value=>m.metric==='sleep_hours'?value.toFixed(1):value.toFixed(0),types=m.metric==='hrv'&&model.body.metrics.filter(o=>o.metric==='hrv').length>1;
    const [name,unit]=m.metric==='hrv'?[types?`HRV ${m.type}`:'HRV',types&&wide?'':', ms']:m.metric==='resting_hr'?['Resting HR',', bpm']:['Sleep',', h'];
    spoken.push(metricLabel(m));
    add(named(name,tick(high),unit),wide?26:72,(y,h)=>{
      const sy=value=>y+3+(high-value)/(high-low)*(h-6);let out=scale(y,h,tick(high),tick(low)),path='',previous=null;
      if(m.metric==='sleep_hours'){if(low<=7&&high>=7){used.add('seven');out+=line(left,sy(7),right,sy(7),'stroke="var(--muted)" stroke-dasharray="4 3"');}}
      else for(const p of points){
        if(p.normal==null){previous=null;continue;}
        path+=`${previous===p.b-1?'L':'M'}${edge(p.b).toFixed(1)} ${sy(p.normal).toFixed(1)}L${edge(p.b+1).toFixed(1)} ${sy(p.normal).toFixed(1)}`;previous=p.b;
      }
      if(path){used.add('normal');out+=`<path d="${path}" fill="none" stroke="var(--muted)" stroke-width="1.2" stroke-dasharray="4 3"/>`;}
      for(const p of points){
        const px=center(p.b),py=sy(p.value);
        if(p.status==='amber'){used.add('off');out+=diamond(px,py,3,false);}
        else if(p.status==='red'){used.add('far');out+=diamond(px,py,3.4,true);}
        else{used.add(weekly?'week':'value');out+=dot(px,py,1.8);}
      }
      return out;
    },{foot,fill:FILL.body});
  }
  if(!lanes.length)return {svg:'',used,spoken,height:0};
  if(weekly&&(show('effects')&&model.effects||show('body')&&model.body))used.add('weekly');
  const TOP=6,total=()=>TOP+lanes.reduce((sum,lane)=>sum+head+lane.h+lane.foot+lane.gap,0)-lanes.at(-1).gap+2+20;
  if(fill)fillLanes(lanes,fill-total());
  let y=TOP;const placed=lanes.map(lane=>{const at=y+head;y=at+lane.h+lane.foot+lane.gap;return {...lane,y:at};}),height=Math.ceil(total()),bottom=total()-20;
  const longest=n>300?52:46,step=[1,2,7,14,28,56,91,182,364,728].find(days=>n/days*(longest+8)<=plot)??1456,faint='stroke="var(--border)" stroke-opacity=".35"';
  let grid='',axis='';
  for(let i=0;i<n;i+=step){
    const gx=edge(i),text=n>300?shortYear(period.days[i]):shortDay(period.days[i]),end=gx+textWidth(text)>width;
    // Narrow, a date line stays inside the lanes, so it crosses no name or number.
    grid+=wide?line(gx,4,gx,bottom,faint):placed.map(lane=>line(gx,lane.y,gx,lane.y+lane.h,faint)).join('');
    if(!end)axis+=label(text,gx.toFixed(1),bottom+14);
  }
  // In a low lane a name of two lines leaves room for the numbers beside it.
  const body=placed.map(lane=>titled(lane.h<40?lane.short:lane.title,lane.y,lane.h)+lane.draw(lane.y,lane.h)).join('');
  return {used,spoken,height,svg:`<svg class="report-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${e(`Graph from ${rangeText(period.from,period.to)}: ${spoken.join(', ')}.`)}">${grid}${body}${axis}</svg>`};
}
const symbol=shape=>`<svg class="report-symbol" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">${shape}</svg>`;
const bar=h=>symbol(`<rect x="5" y="${12-h}" width="6" height="${h}" fill="var(--text)"/>`);
const dashed='stroke="var(--muted)" stroke-width="1.4" stroke-dasharray="4 3"';
const KEY=[['taken','Taken',symbol(dot(8,6,2.6))],['missed','Not logged',symbol(dot(8,6,2.8,'var(--paper)','var(--text)'))],['skipped','Skipped',symbol(cross(8,6))],['moved','Moved',symbol(square(5,6,2.8,true)+square(12,6,2.8,false))],
  ['level','Estimated level',symbol('<path d="M0 10C4 2 6 2 8 4S13 9 16 10" fill="none" stroke="var(--series-0)" stroke-width="1.8"/>')],['weight','Weigh-in',symbol(dot(8,6,2,'var(--muted)'))],['average','7-day average',symbol(line(0,6,16,6,'stroke="var(--text)" stroke-width="2"'))],
  ['severity0','Severity not recorded',symbol('<rect x="5" y="9" width="6" height="3" fill="var(--muted)"/>')],['severity1','Mild',bar(SEVERITY_HEIGHT[1])],['severity2','Moderate',bar(SEVERITY_HEIGHT[2])],['severity3','Severe',bar(SEVERITY_HEIGHT[3])],
  ['value','Daily value',symbol(dot(8,6,1.8))],['week','Weekly average',symbol(dot(8,6,1.8))],['off','Low or high',symbol(diamond(8,6,3,false))],['far','Very low or very high',symbol(diamond(8,6,3.4,true))],['normal','Own 7-day normal',symbol(line(0,6,16,6,dashed))],['seven','7 hours of sleep',symbol(line(0,6,16,6,dashed))]];
// The key of a drawing has only what that drawing used, so a phone's row group gets its own part.
export function renderKeyFor(used,model,settings,{group=false}={}){
  const items=KEY.filter(([key])=>used.has(key)).map(([,text,shape])=>`<span>${shape}${e(text)}</span>`).join('');
  const notes=[used.has('level')?LEVEL_NOTE:'',used.has('weekly')?(group?'Each mark is one week.':'Side effects and body data: each mark is one week.'):'',used.has('dense')?'Daily doses are not marked one by one.':'',
    used.has('more')?`${i18nFor(model).tn('counts.moreSideEffect',model.effects.rows.length-EFFECT_ROWS)} in the table below.`:''].filter(Boolean).join(' ');
  return `<div class="report-key">${items}</div>${notes?`<p class="fine">${e(notes)}</p>`:''}`;
}
// A phone's timeline: one graph per row group, each with its own dates and its part of the key.
function narrowTimeline(model,settings){
  return TIMELINE_GROUPS.map(only=>{
    const group=renderTimeline(model,settings,{width:NARROW,only});
    return group.svg?`<div class="report-group" data-report-group="${only}">${group.svg}${renderKeyFor(group.used,model,settings,{group:true})}</div>`:'';
  }).join('');
}

// --- Page 1 in print ---
// The height page 1 has left for the timeline, for each paper: the width inside the margins and the
// height report.css gives the summary (mm). The text sizes are report.css's print sizes and the letter
// width is an average, so the result is close, not exact. report.css keeps the summary on its page
// whatever the estimate: a drawing that is a little too tall is drawn a little smaller.
export const PAPERS=Object.freeze({letter:{width:187.9,height:251},a4:{width:182,height:269}});
const MM=96/25.4,PT=4/3,SMALL=8.5*PT,SMALL_LINE=SMALL*1.35,GLYPH=.53;
// A drawing at less than this share of its size would have text too small to read.
const SMALLEST=.75;
const textPx=(text,size)=>[...text].length*size*GLYPH;
const plain=html=>html.replace(/<[^>]+>/g,'').replace(/&[a-z0-9#]+;/gi,'x').trim();
function textLines(text,width,size){
  return text.split('\n').reduce((sum,part)=>{
    let lines=1,used=0;
    for(const word of part.split(' ')){const px=textPx(word,size),gap=used?size*GLYPH:0;if(used&&used+gap+px>width){lines++;used=px;}else used+=gap+px;}
    return sum+lines;
  },0);
}
const blocks=html=>html.split(/<br>|<span class="fine">/).map(plain).filter(Boolean);
// An auto-layout table: columns as wide as their text where that fits, otherwise between their longest word and their text.
function tablePx(html,width){
  const rows=[...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(row=>[...row[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(cell=>blocks(cell[1])));
  const columns=rows[0].map((_,i)=>{const texts=rows.flatMap(row=>row[i]);return {most:12+Math.max(0,...texts.map(t=>textPx(t,SMALL))),least:12+Math.max(0,...texts.flatMap(t=>t.split(' ')).map(w=>textPx(w,SMALL)))};});
  const most=columns.reduce((sum,c)=>sum+c.most,0),least=columns.reduce((sum,c)=>sum+c.least,0),share=most<=width?0:Math.max(0,(width-least)/(most-least));
  const widths=columns.map(c=>most<=width?c.most*width/most:c.least+(c.most-c.least)*share);
  return rows.reduce((sum,row)=>sum+Math.max(1,...row.map((cell,i)=>cell.reduce((n,text)=>n+textLines(text,widths[i]-12,SMALL),0)))*SMALL_LINE+6*PT+1,0);
}
function tilesPx(html,width){
  const tiles=[...html.matchAll(/<div>([\s\S]*?)<\/div>/g)].map(tile=>[...tile[1].matchAll(/<d([td])( class="fine")?>([\s\S]*?)<\/d[td]>/g)].map(([,tag,fine,text])=>({text:plain(text),big:tag==='d'&&!fine})));
  if(!tiles.length)return 0;
  const gap=8*PT,columns=Math.min(tiles.length,Math.floor((width+gap)/(140+gap))),inner=(width-(columns-1)*gap)/columns-12*PT-2;
  const heights=tiles.map(tile=>tile.reduce((sum,{text,big})=>sum+textLines(text,inner,big?11.5*PT:SMALL)*(big?11.5*PT*1.35:SMALL_LINE),8*PT+2));
  let total=12*PT;for(let i=0;i<heights.length;i+=columns)total+=Math.max(...heights.slice(i,i+columns))+(i?gap:0);
  return total;
}
function keyPx(html,width){
  const [key,note='']=html.split('</div>'),items=[...key.matchAll(/<span>[\s\S]*?<\/svg>([^<]*)<\/span>/g)].map(m=>21+textPx(m[1],SMALL));
  let rows=1,used=0;for(const px of items){if(used&&used+14+px>width){rows++;used=px;}else used+=(used?14:0)+px;}
  return 4+rows*SMALL_LINE+(rows-1)*2+(note?16+textLines(plain(note),width,SMALL)*SMALL_LINE:0);
}
export function pageOneSpace({title,made,note,medicines,tiles,key},paper){
  const {width,height}=PAPERS[paper],px=width*MM,lines=html=>[...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(m=>plain(m[1])).filter(Boolean);
  // The header's two blocks stand side by side unless the longer lines leave no room for that.
  const small=lines(made),attribution=lines(title).slice(2),left=Math.max(...lines(title).map((text,i)=>textPx(text,i>1?SMALL:10*PT))),right=Math.max(...small.map(text=>textPx(text,SMALL)));
  const heading=24+16*PT*1.35+10*PT*1.4+8+attribution.reduce((sum,text)=>sum+textLines(text,px,SMALL)*SMALL_LINE+2,0),side=4+small.length*(SMALL_LINE+2);
  const header=(left+24+right>px?heading+8+side:Math.max(heading,side))+13;
  const noted=note?6*PT+8*PT+2+(1+textLines(note,px-16*PT-2,9*PT))*9*PT*1.4:0;
  const footer=6*PT+textLines(`${REPORT_FOOTER} ${REPORT_MADE}`,px,SMALL)*SMALL_LINE;
  const used=header+noted+(medicines?12*PT+tablePx(medicines,px):0)+(tiles?tilesPx(tiles,px):0)+8*PT+12*PT*1.4+4*PT+keyPx(key,px)+footer;
  return (height*MM-used)*WIDE/px;
}

// --- Tables and facts ---
// One block per cell, so a phone can show each row as a short list (styles.css). An empty cell stays empty.
const td=(head,value)=>`<td data-label="${e(head)}">${value===''?'':`<div>${value}</div>`}</td>`;
function table(heads,rows){
  return `<table class="report-table"><thead><tr>${heads.map(h=>`<th scope="col">${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map((value,i)=>td(heads[i],value)).join('')}</tr>`).join('')}</tbody></table>`;
}
const section=(id,title,content)=>content?`<section class="report-section" data-report-section="${id}"><h3>${e(title)}</h3>${content}</section>`:'';
const fact=(title,value,...fine)=>`<div><dt>${e(title)}</dt><dd>${value}</dd>${fine.filter(Boolean).map(text=>`<dd class="fine">${text}</dd>`).join('')}</div>`;
export function scheduleText(plan,settings,{tn}=english){
  const time=clockText(plan.local_time,settings),zone=plan.timezone&&plan.timezone!==settings.timezone?` (${readableZone(plan.timezone)})`:'';
  const names=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const rule=plan.rule==='interval'?`${tn('counts.everyDays',plan.interval_days)}${plan.interval_days%7===0?` (${weekday(plan.start_date)})`:''}`:
    plan.rule==='weekdays'?`Every ${listFormat({style:'long',type:'conjunction'},settings.locale).format([...plan.weekdays].sort((a,b)=>(a+6)%7-(b+6)%7).map(i=>names[i]))}`:
    `On ${tn('counts.chosenDate',plan.dates.length)}`;
  return `${rule} at ${time}${zone}`;
}
// What the plan itself says about the dose: the amount now and every later step.
function planDose(plan,today,unit){
  const steps=plan.steps??[],now=[...steps].reverse().find(s=>s.from_date<=today)?.dose??plan.dose;
  return {now:doseText(now,unit),later:steps.filter(s=>s.from_date>today).map(s=>`${doseText(s.dose,unit)} from ${recapDate(s.from_date)}`)};
}
const untilText=(plan,settings,now,{tn})=>[plan.valid_from_at&&Date.parse(plan.valid_from_at)>now?`from ${recapDate(localDate(Date.parse(plan.valid_from_at),plan.timezone))}`:'',
  plan.valid_until_at?`until ${recapDate(localDate(Date.parse(plan.valid_until_at),plan.timezone))}`:'',plan.end_date?`until ${recapDate(plan.end_date)}`:'',plan.max_count?`${tn('counts.dose',plan.max_count)} in all`:''].filter(Boolean).join(', ');
const medicineName=(med,dose='')=>{const substance=med.substance?.name;return `<strong>${e(keepMg(med.label))}${dose}</strong>${substance&&substance!==med.label?`<span class="fine">${e(keepMg(substance))}</span>`:''}`;};

function medicinesTable(model,settings){
  const {period}=model,i18n=i18nFor(model);
  if(!model.meds.length)return '';
  const heads=period.current?['Medicine and dose','Schedule','On this dose','Last dose','Next planned']:['Medicine and dose','On this dose','Last dose'];
  return `<div class="report-medicines">${table(heads,model.meds.map(med=>{
    const dose=med.last?` ${doseText(med.last.jab.dose,med.unit)}`:'',step=med.step;
    const on=step?`${e(spanText(dateDistance(step.from,period.to)+1,i18n))}<span class="fine">Since ${recapDate(step.from)}, ${e(i18n.tn('counts.dose',step.doses.length))}</span>`:'No dose logged';
    const last=med.last?e(stamp(med.last.at,settings)):'None logged';
    const schedule=med.plans.length?med.plans.map(plan=>e(scheduleText(plan,settings,i18n))).join('<br>'):'No plan in Peakfade';
    const next=med.next?`${doseText(med.next.dose,med.unit)}<span class="fine">${e(stamp(med.next.at,settings))}</span>`:'None planned';
    return period.current?[medicineName(med,dose),schedule,on,last,next]:[medicineName(med,dose),on,last];
  }))}</div>`;
}
function summaryTiles(model,settings){
  const {period,weight,effects,body,counts}=model,unit=settings.weight_unit??'kg',tiles=[];
  if(model.rows.length){
    const other=[counts.skipped?`${counts.skipped} skipped`:'',counts.moved?`${counts.moved} moved`:'',counts.missed?`${counts.missed} not logged`:''].filter(Boolean).join(', ');
    tiles.push(fact('Doses in this period',`${counts.taken} taken`,other||'None skipped, moved or not logged'));
  }
  if(effects){
    const weeks=period.days.length<=28?'in this period':'in the last 4 weeks of the period';
    const days=n=>e(i18nFor(model).tn('counts.day',n));
    tiles.push(effects.recentDays?fact('Side effects',days(effects.recentDays),weeks,e(effects.recent.slice(0,3).map(row=>`${row.label} ${row.days}`).join(', '))):fact('Side effects',days(0),weeks,`${days(effects.days.size)} in the whole period`));
  }
  if(weight){
    const f=weight.facts,rule={first_dose:'first dose',first_weigh_in:'first weigh-in',chosen_date:'the chosen start'}[f.start_rule];
    tiles.push(fact('Weight',weightText(f.last.kg,unit),recapDate(weight.last.day),
      f.sinceFirst==null?'':`${e(formatWeightChange(f.sinceFirst,unit))} (${percentText(f.percent)}) since ${rule}, ${recapDate(f.start_date)}`,
      weight.perWeek==null?'':`4 weeks: ${e(formatWeightChange(weight.perWeek,unit))} a week`,
      f.currentBMI==null?'':`BMI ${f.currentBMI.toFixed(1)}${f.startBMI==null||f.first===f.last?'':`, ${f.startBMI.toFixed(1)} at start`}`));
  }
  if(body){
    const s=body.latest.signals,status=bodyStatusText(s),lines=[];
    if(usableSignal(s.hrv))lines.push(`HRV ${metricValue('hrv',s.hrv.value)}${s.hrv.baseline_values>=3?`, normal ${s.hrv.baseline_7d.toFixed(0)}`:''}`);
    if(usableSignal(s.resting_hr))lines.push(`Resting HR ${metricValue('resting_hr',s.resting_hr.value)}${s.resting_hr.baseline_values>=3?`, normal ${s.resting_hr.baseline_7d.toFixed(0)}`:''}`);
    if(usableSignal(s.sleep_hours))lines.push(`Sleep ${metricValue('sleep_hours',s.sleep_hours.value)}`);
    tiles.push(fact(`${BODY_STATUS_NAME}, ${shortDay(body.latest.day)}`,e(status.word),...lines.map(e)));
  }
  return tiles.length?`<dl class="report-tiles">${tiles.join('')}</dl>`:'';
}
function planSection(model,settings){
  const {period}=model;if(!period.current||!model.meds.some(med=>med.plans.length))return '';
  const rows=model.meds.flatMap(med=>(med.plans.length?med.plans:[null]).map(plan=>{
    const route=e(routeLabel(med.route,i18nFor(model)));
    if(!plan)return [medicineName(med),route,'No plan in Peakfade','',''];
    const dose=planDose(plan,period.today,med.unit),until=untilText(plan,settings,period.now,i18nFor(model));
    return [medicineName(med),route,e(scheduleText(plan,settings,i18nFor(model)))+(until?`<span class="fine">${e(until)}</span>`:''),dose.now,dose.later.map(e).join('<br>')];
  }));
  if(!rows.length)return '';
  const heads=['Medicine','Route','Schedule','Planned dose','Planned changes'],drop=rows.every(row=>!row[4])?4:5;
  return table(heads.slice(0,drop),rows.map(row=>row.slice(0,drop)));
}
const STATUS={taken:'Taken',skipped:'Skipped',missed:'Not logged'};
// The clock times of one line: one time, or the span from the earliest to the latest. The span
// starts after the longest stretch of the day without a dose, so it may run past midnight. Up to
// three doses far from the usual time (outside the 6 hours that hold the others) are named by date.
const SPAN_MINUTES=360,ODD_DOSES=3;
export function clockSpan(rows,settings){
  const times=rows.map(row=>{const p=localParts(row.at,settings.timezone);return {row,minute:Number(p.hour)*60+Number(p.minute)};});
  const clock=time=>formatClock(time.row.at,settings),after=(a,b)=>(b-a+1440)%1440;
  const span=list=>{
    const sorted=[...new Map(list.map(time=>[time.minute,time])).values()].sort((a,b)=>a.minute-b.minute);
    if(sorted.length===1)return `at ${clock(sorted[0])}`;
    let start=0,widest=-1;
    sorted.forEach((time,i)=>{const free=after(sorted[(i+sorted.length-1)%sorted.length].minute,time.minute);if(free>widest){widest=free;start=i;}});
    return `between ${clock(sorted[start])} and ${clock(sorted[(start+sorted.length-1)%sorted.length])}`;
  };
  if(times.length>3){
    const usual=[...new Set(times.map(time=>time.minute))].map(from=>times.filter(time=>after(from,time.minute)<=SPAN_MINUTES)).reduce((best,list)=>list.length>best.length?list:best,[]);
    const odd=times.filter(time=>!usual.includes(time));
    if(odd.length&&odd.length<=ODD_DOSES&&usual.length>=3*odd.length)return `usually ${span(usual)}, ${odd.map(time=>`${recapDate(time.row.day)} at ${clock(time)}`).join(', ')}`;
  }
  return span(times);
}
const everyText=(days,{tn})=>days===1?'Daily':days===7?'Weekly':tn('counts.everyDays',days);
// The usual interval of one line, with its range when the gaps differ, and the doses a day when not one.
export function intervalText({rows,days,gaps},i18n=english){
  const perDay=days.map(day=>rows.filter(row=>row.day===day).length),low=Math.min(...perDay),high=Math.max(...perDay);
  const daily=high===1?'':low===high?`${high} a day`:`${low} to ${high} a day`;
  if(!gaps.length)return daily;
  const least=Math.min(...gaps),most=Math.max(...gaps),sorted=[...gaps].sort((a,b)=>a-b),middle=sorted[Math.floor((sorted.length-1)/2)];
  const every=least===most?(daily&&least===1?'':everyText(least,i18n)):`${everyText(middle,i18n)}, ${least} to ${most} days apart`;
  return [every,daily].filter(Boolean).join(', ');
}
// Every site of one line in the order first used, with its number of doses where one came back.
function siteText(rows,i18n){
  const counts=new Map();for(const row of rows){const site=row.oral?routeLabel('By mouth',i18n):row.site;counts.set(site,(counts.get(site)??0)+1);}
  if(counts.size===1){const [site]=counts.keys();return site;}
  const once=[...counts.values()].every(n=>n===1);
  return [...counts].map(([site,n])=>{const name=site||'Not recorded';return once?name:`${name} ${n}`;}).join(', ');
}
function doseStatus(group,period,settings,{tn}){
  const [first]=group.rows,single=group.rows.length===1;
  if(group.kind==='moved')return e(`Moved to ${stamp(first.movedTo,settings)}`);
  const parts=[STATUS[group.kind]];
  if(group.after!=null)parts.push(`${tn('counts.day',group.after)} after the previous dose`);
  for(const row of group.rows)if(row.movedFrom)parts.push(single?`moved from ${recapDate(row.movedFrom)}`:`${recapDate(row.day)} moved from ${recapDate(row.movedFrom)}`);
  const noted=group.rows.filter(row=>row.noted).length,fine=[group.open==null?'':`No dose in the ${tn('counts.day',group.open)} to ${recapDate(period.to)}`,noted?`${noted} with a note (see Notes)`:''].filter(Boolean);
  return e(parts.join(', '))+fine.map(text=>`<span class="fine">${e(text)}</span>`).join('');
}
function doseRows(model,settings,names){
  if(!model.groups.length)return '';
  const heads=['Dates','Medicine','Amount','Doses','Interval','Injection sites','Status'],site=model.groups.some(group=>group.rows.some(row=>row.site||row.oral)),i18n=i18nFor(model);
  const rows=model.groups.map(group=>{
    const {rows,from,to}=group,name=names(group)??group.label;
    const dates=rows.length===1?e(stamp(rows[0].at,settings)):`${rangeText(from,to)}<span class="fine">${e(clockSpan(rows,settings))}</span>`;
    return [dates,e(keepMg(name)),doseText(group.dose,group.unit),String(rows.length),e(intervalText(group,i18n)),group.kind==='taken'?e(keepMg(siteText(rows,i18n))):'',doseStatus(group,model.period,settings,i18n)];
  });
  const keep=row=>site?row:row.filter((_,i)=>i!==5);
  return table(keep(heads),rows.map(keep))+(model.groups.some(group=>group.rows.length>1)?`<p class="fine">${GROUPS_NOTE}</p>`:'');
}
function stepsSection(model,settings){
  if(!model.steps.length)return '';
  const unit=settings.weight_unit??'kg',many=model.meds.length>1,weight=model.steps.some(s=>s.weight!=null),effects=!!model.effects||model.steps.some(s=>s.effectDays);
  const heads=[...(many?['Medicine']:[]),'Dose','First to last dose','Doses',...(weight?['Weight change']:[]),...(effects?['Side-effect days']:[])];
  return table(heads,model.steps.map(step=>[...(many?[e(keepMg(step.label))]:[]),doseText(step.dose,step.unit),rangeText(step.from,step.doses.at(-1).day),String(step.doses.length),
    ...(weight?[step.weight==null?'Not enough weigh-ins':e(formatWeightChange(step.weight,unit))]:[]),...(effects?[String(step.effectDays)]:[])]))+`<p class="fine">${[STEPS_NOTE,weight?STEPS_WEIGHT:'',effects?STEPS_EFFECTS:''].filter(Boolean).join(' ')}</p>`;
}
// The level and the weight are drawn on the timeline only (18a); their sections say the numbers.
function levelSection(model,settings){
  return model.levels.map(level=>{
    const {period}=model,s=level.substance;
    return `<div class="report-level">${model.levels.length>1?`<h4>${e(keepMg(level.label))}</h4>`:''}<p>On ${e(stamp(period.asOf,settings))}: <strong>${mg(levelText(level.level,s),level.unit)}</strong>${level.percent==null?'':`, ${level.percent.toFixed(0)}% of latest-dose peak`}. 7-day average ${mg(levelText(level.average,s),level.unit)}. Highest in this period ${mg(levelText(level.highest,s),level.unit)}.</p>${s.warning?`<p class="fine">${e(s.warning)}</p>`:''}</div>`;
  }).join('')+(model.levels.length?`<p class="fine">${LEVEL_NOTE} The amount in the body is calculated from the logged doses.</p>`:'');
}
function weightSection(model,settings){
  const w=model.weight;if(!w)return '';
  const unit=settings.weight_unit??'kg';
  return `<dl class="report-facts">${[
    fact('Start of period',weightText(w.first.kg,unit),recapDate(w.first.day)),
    w.days.length>1?fact('End of period',weightText(w.last.kg,unit),recapDate(w.last.day)):'',
    w.change==null?'':fact('Change',e(formatWeightChange(w.change,unit)),percentText(w.percent)),
    w.average.kg==null?'':fact('7-day average',weightText(w.average.kg,unit),`Weigh-ins on ${w.average.count} of the last 7 days`),
    fact('Weigh-ins',e(i18nFor(model).tn('counts.day',w.days.length))),
  ].join('')}</dl>`;
}
function afterText(row){
  return row.after.filter(a=>a.counts.length).map(a=>{
    let counts=a.counts,more='';
    if(counts.length>8){counts=[...counts].sort((x,y)=>y[1]-x[1]||x[0]-y[0]).slice(0,8).sort((x,y)=>x[0]-y[0]);more=', and other days';}
    return (row.after.length>1?`${a.label}: `:'')+counts.map(([day,n])=>`${day===0?'dose day':`day ${day}`} (${n})`).join(', ')+more;
  }).join('; ');
}
function effectsSection(model){
  if(!model.effects)return '';
  const after=model.effects.rows.map(afterText),any=after.some(Boolean),heads=['Side effect','Days logged','Strongest',...(any?['Days after a dose (times)']:[])];
  return table(heads,model.effects.rows.map((row,i)=>[e(keepMg(row.label)),String(row.days.size),row.strongest?e(severityLabel(row.strongest,i18nFor(model))):'Not recorded',...(any?[e(after[i])]:[])]));
}
const lower=text=>text.charAt(0).toLowerCase()+text.slice(1);
function feelingsSection(model){
  return model.feelings.length?table(['Rating','Days recorded','Answers'],model.feelings.map(row=>[e(row.label),String(row.recorded),
    e(row.counts.filter(c=>c.days).map((c,i)=>`${i?lower(c.phrase):c.phrase} on ${i18nFor(model).tn('counts.day',c.days)}`).join(', '))])):'';
}
function bodySection(model){
  const b=model.body;if(!b)return '';
  const off=m=>!(m.off+m.far)?'None':m.metric==='sleep_hours'?`${m.off+m.far} under 7 h${m.far?`, ${m.far} of them under 5 h`:''}`:[m.off?`${m.off} ${m.metric==='hrv'?'low':'high'}`:'',m.far?`${m.far} very ${m.metric==='hrv'?'low':'high'}`:''].filter(Boolean).join(', ');
  const normal=m=>{if(m.metric==='sleep_hours')return '';const p=m.points.findLast(p=>p.normal!=null);return p?metricValue(m.metric,p.normal,1):'Needs 3 values';};
  const rows=b.metrics.map(m=>[e(metricLabel(m)),`${m.count} of ${model.period.days.length}`,metricValue(m.metric,m.mean,1),`${metricValue(m.metric,m.min)} to ${metricValue(m.metric,m.max)}`,normal(m),off(m)]);
  const total=b.counts.good+b.counts.watch+b.counts.strain,status=total?`<p><strong>${BODY_STATUS_NAME}:</strong> ${[['Good',b.counts.good],['Watch',b.counts.watch],['Strain',b.counts.strain]].filter(([,n])=>n).map(([word,n])=>`${word} on ${e(i18nFor(model).tn('counts.day',n))}`).join(', ')}.</p>`:'';
  return table(['Measurement','Days','Average','Lowest to highest','Own 7-day normal, latest','Days off normal'],rows)+status+`<p class="fine">${BODY_NOTE}${b.sdnn?' '+SDNN_SIGNAL_NOTE:''}</p>`;
}
function notesSection(model,settings){
  return model.notes.length?`<dl class="report-notes">${model.notes.map(n=>`<div><dt>${e(n.at==null?recapDate(n.day):stamp(n.at,settings))} · ${e(keepMg(n.title))}${n.dose==null?'':` ${doseText(n.dose,n.unit)}${n.site?` · ${e(keepMg(n.site))}`:''}`}</dt><dd class="notes">${e(keepMg(n.text.trim()))}</dd></div>`).join('')}</dl>`:'';
}
// The space between the two lines counts in print, where report.css sets them on one line.
const reportFooter=()=>`<div class="report-footer"><p>${REPORT_FOOTER}</p> <p>${REPORT_MADE}</p></div>`;
const privateText=(attribute,title,text,tag)=>{const value=text.trim();return `<${tag} ${attribute}${value?'':' hidden'}>${title?`<h3>${title}</h3>`:''}<p class="${title?'notes':'report-name'}">${e(value)}</p></${tag}>`;};

export function renderReportSheet(data,model,state,{now=Date.now()}={}){
  if(model.error)return `<article class="report-sheet" id="report-sheet"><p role="status">${e(model.error)}</p></article>`;
  const {period}=model,settings=data.settings,names=row=>data.choices?.find(m=>m.id===row.medication_id)?.name;
  const title=`<p class="report-brand">${BRAND.logo}<span>${e(BRAND.name)} report</span></p><h2>${e(keepMg(reportHeading(model)))}</h2><p><strong>${rangeText(period.from,period.to)}</strong> <span class="report-self">${period.key==='custom'?'':`${e(period.label)} · `}Self-reported data</span></p>${titleLines(data,valueSources(data,model.sources))}`;
  const made=`${privateText('data-report-name','',state.name,'div')}<p class="fine">Generated ${e(stamp(now,settings))} ${e(shortZone(now,settings.timezone))}</p><p class="fine">Times in ${e(readableZone(settings.timezone))}</p>`;
  const medicines=medicinesTable(model,settings),tiles=summaryTiles(model,settings),wide=renderTimeline(model,settings,{width:WIDE}),key=renderKeyFor(wide.used,model,settings);
  // Print draws the timeline as tall as page 1 has room for, once for each paper; report.css shows the right one.
  const fills=wide.svg?Object.keys(PAPERS).map(paper=>{const space=pageOneSpace({title,made,note:state.note.trim(),medicines,tiles,key},paper);return {paper,space,...renderTimeline(model,settings,{width:WIDE,fill:Math.max(1,space)})};}).filter(({space,height})=>space>=height*SMALLEST):[];
  // With too little room on page 1 the timeline keeps its own size, one graph per row group: those that fit stay on
  // page 1, the others and the details follow on the next pages.
  const over=wide.svg&&fills[0]?.paper!=='letter',printed=fills.map(({paper})=>` report-fill-${paper}`).join('')+(over?' report-over':'');
  const drawings=fills.map(({paper,svg})=>[paper,svg]).concat(over?[['over',TIMELINE_GROUPS.map(only=>renderTimeline(model,settings,{width:WIDE,only}).svg).join('')]]:[]);
  const timeline=wide.svg?`<figure class="report-timeline"><figcaption><h3>Timeline</h3></figcaption><div class="report-wide report-drawing">${wide.svg}</div>${drawings.map(([name,svg])=>`<div class="report-print report-print-${name}">${svg}</div>`).join('')}<div class="report-wide">${key}</div><div class="report-narrow">${narrowTimeline(model,settings)}</div></figure>`:'';
  const summary=`<section class="report-summary${printed}"><header class="report-header"><div class="report-title">${title}</div>
    <div class="report-made">${made}</div></header>
    ${privateText('data-report-note','Note for the doctor or coach',state.note,'section')}${medicines}${tiles}${timeline}${model.empty?'<p role="status">Nothing logged in this period.</p>':''}${reportFooter()}</section>`;
  const details=section('plan','Medicines and current plan',planSection(model,settings))+section('doses','Doses',doseRows(model,settings,names))+section('amounts','By dose amount',stepsSection(model,settings))+
    section('level','Estimated level',levelSection(model,settings))+section('weight','Weight',weightSection(model,settings))+section('effects','Side effects',effectsSection(model))+
    section('feelings','Check-ins',feelingsSection(model))+section('body','Body data',bodySection(model))+section('notes','Notes',notesSection(model,settings));
  return `<article class="report-sheet" id="report-sheet" aria-label="Report">${summary}${details?`<div class="report-details">${details}${reportFooter()}</div>`:''}</article>`;
}
export function reportMedicines(model){
  return model.choices.length?`<legend>Medicines</legend>${model.choices.map(c=>`<label class="report-check"><input type="checkbox" data-report-field="medicine" value="${e(c.key)}"${c.selected?' checked':''}><span>${e(keepMg(c.label))}</span></label>`).join('')}`:'<legend>Medicines</legend><p class="fine">No doses in this period.</p>';
}
export function renderReportOptions(model,state){
  return `<section class="panel report-options" aria-labelledby="report-options-title"><h2 id="report-options-title">Report options</h2>
    <label>Period<select data-report-field="period">${REPORT_PERIODS.map(([key,text])=>`<option value="${key}"${key===state.period?' selected':''}>${text}</option>`).join('')}</select></label>
    <div class="form-grid" data-report-dates${state.period==='custom'?'':' hidden'}><label>From<input type="date" data-report-field="from" value="${e(state.from)}"></label><label>To<input type="date" data-report-field="to" value="${e(state.to)}"></label></div>
    <p class="form-error" role="alert" data-report-error>${e(model.error)}</p>
    <fieldset data-report-medicines>${reportMedicines(model)}</fieldset>
    <label class="report-check"><input type="checkbox" data-report-field="notes"${state.notes?' checked':''} aria-describedby="report-notes-help"><span>Include notes</span></label><p class="fine" id="report-notes-help">${NOTES_HELP}</p>
    <label>Name on the report <span class="muted">optional</span><input type="text" data-report-field="name" value="${e(state.name)}" maxlength="${NAME_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="report-private"></label>
    <label>Note for your doctor or coach <span class="muted">optional · up to ${NOTE_LENGTH} characters</span><textarea data-report-field="note" rows="3" maxlength="${NOTE_LENGTH}" autocomplete="off" aria-describedby="report-private">${e(state.note)}</textarea></label>
    <p class="fine" id="report-private">${PRIVATE_FIELDS}</p>
    <button type="button" class="primary full" data-report-print${model.error?' disabled':''}>Print or save as PDF</button>
    <p class="fine">In the print window, choose Save as PDF. On iPhone or iPad, share the print preview and save it to Files. Colour is not needed.</p></section>`;
}
// Where the report was opened from, and where its back link goes: #report from Settings, #report/plan
// from Plan, and #report/recap/from/to from Recap with the dates Recap showed. From Settings the page
// stands under the Settings menu with Report open, so it has no back link (Daniel 60776).
const ORIGINS=Object.freeze({recap:['#recap','Back to Recap'],plan:['#plan','Back to Plan']});
export function reportRoute(hash){
  const [page,origin,from,to]=String(hash??'').replace(/^#/,'').split('/');
  if(page!=='report')return null;
  if(origin==='plan')return {origin,dates:null};
  return origin==='recap'?{origin,dates:validDate(from)&&validDate(to)&&from<=to?{from,to}:null}:{origin:'settings',dates:null};
}
// Arriving at the report: the back link's place, and Recap's period. Every other choice stays as it was.
export function openReport(state,hash,{timezone},now=Date.now()){
  const route=reportRoute(hash);if(!route)return;
  state.origin=route.origin;
  if(!route.dates)return;
  const today=localDate(now,timezone),{from}=route.dates,to=route.dates.to>today?today:route.dates.to;
  if(to===today&&from===addDays(today,-27))state.period='4w';
  else Object.assign(state,{period:'custom',from,to});
}
export function renderReport(data,state,{now=Date.now(),model=reportModel(data,state,now)}={}){
  const [back,text]=ORIGINS[state.origin]??[];
  return `<div class="report-page"><header class="page-heading"><div><h1>${REPORT_NAME}</h1>${back?`<p class="muted"><a href="${back}">${text}</a></p>`:''}</div></header><div class="report-layout">${renderReportOptions(model,state)}${renderReportSheet(data,model,state,{now})}</div></div>`;
}
// The Settings section, on its own tab (19a). The menu's Report link opens the report itself (settingsHref),
// so this panel only keeps the tab in the owner's list.
export const reportSettings=()=>`<section class="panel settings-report"><h2>${REPORT_NAME}</h2><p>A summary of your doses, estimated level, weight, side effects and body data to print or save as PDF. <a href="#report">Open the report</a>.</p></section>`;

// Options repaint the sheet in place, so a field in use keeps its focus. Typing a name or note
// only changes that text on the sheet. Nothing here reads or writes anything outside the page.
export function bindReport(host,{data,state,now=()=>Date.now(),current=()=>true,print=()=>globalThis.window?.print?.(),retitle=()=>{}}){
  const page=host.querySelector('.report-page');if(!page)return;
  const $=selector=>page.querySelector(selector);
  const paint=(medicines=false)=>{
    const at=now(),model=reportModel(data,state,at);
    $('#report-sheet').outerHTML=renderReportSheet(data,model,state,{now:at});
    $('[data-report-error]').textContent=model.error;
    $('[data-report-print]').disabled=!!model.error;
    if(medicines)$('[data-report-medicines]').innerHTML=reportMedicines(model);
    retitle(reportTitle(model));
    return model;
  };
  const privateField=(field,selector)=>{
    const target=$(selector);if(!target)return;
    const text=state[field].trim();target.hidden=!text;target.querySelector('p').textContent=text;
  };
  page.addEventListener('input',event=>{
    if(!current())return;
    const field=event.target.dataset?.reportField;
    if(field==='name'){state.name=event.target.value;privateField('name','[data-report-name]');}
    if(field==='note'){state.note=event.target.value;privateField('note','[data-report-note]');}
  });
  page.addEventListener('change',event=>{
    if(!current())return;
    const target=event.target,field=target.dataset?.reportField;
    if(field==='period'){
      state.period=target.value;
      if(state.period==='custom'&&!state.from){const today=localDate(now(),data.settings.timezone);state.from=addDays(today,-27);state.to=today;$('[data-report-field="from"]').value=state.from;$('[data-report-field="to"]').value=state.to;}
      $('[data-report-dates]').hidden=state.period!=='custom';paint(true);
    }else if(field==='from'||field==='to'){state[field]=target.value;paint(true);}
    else if(field==='medicine'){if(target.checked)state.excluded.delete(target.value);else state.excluded.add(target.value);paint();}
    else if(field==='notes'){state.notes=target.checked;paint();}
  });
  page.addEventListener('click',event=>{
    if(!current()||!event.target.closest('[data-report-print]'))return;
    // A fresh paint, so "Generated" is the moment of printing.
    if(!paint().error)print();
  });
}
