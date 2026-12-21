// Report for a doctor or coach (pdf-report-1): the page, its options and the printable sheet.
// The browser's own print window makes the PDF; no library and no request is involved. The name
// and the note typed here live in this page's memory only.
import { mg, keepMg, escapeHTML as e, amountWithUnit } from './chart.js';
import { levelText } from './catalog.js';
import { BRAND } from './brand.js';
import { DAY } from './engine.js';
import { formatClock, localParts, dateFormat, numberFormat, listFormat, LOCALE } from './time.js';
import { english } from './i18n/translator.js';
import { routeLabel, severityLabel, checkInRowLabel } from './i18n/labels.js';
import { addDays, dateDistance, localDate, validDate } from './planner.js';
import { kgToUnit } from './logs.js';
import { formatWeightChange } from './logs-ui.js';
import { recapDate } from './recap.js';
import { answerClauses } from './recap-ui.js';
import { readableZone, shortZone } from './entry-time.js';
import { sleepText, bodyStatusText, metricLabel as metricName } from './metric-ui.js';
import { valueSources, titleLines } from './intervals-ui.js';
import { reportModel, usableSignal, newReportState, periodName, REPORT_PERIODS, NAME_LENGTH, NOTE_LENGTH, WEEKLY_FROM_DAYS } from './report.js';
export { newReportState, reportModel };

// i18n-3-6: the report's words are the catalog's (report.*), in the translator the model carries (the
// loaded data's). Dates and weekdays follow settings.locale; without one they are British English, as
// before. These constants keep the catalog's English for code and tests that name them.
export const REPORT_NAME=english.t('report.title');
export const REPORT_FOOTER=english.t('report.footer.estimate');
export const REPORT_MADE=english.t('report.footer.made');
export const PRIVATE_FIELDS=english.t('report.options.private');
export const NOTES_HELP=english.t('report.options.notesHelp');
export const GROUPS_NOTE=english.t('report.doses.groupsNote');
// 386a: the app has no word "step" for a dose amount, so the report has none either.
export const STEPS_NOTE=english.t('report.amounts.note');
export const STEPS_WEIGHT=english.t('report.amounts.weightNote');
export const STEPS_EFFECTS=english.t('report.amounts.effectsNote');
export const LEVEL_NOTE=english.t('report.level.note');
export const BODY_NOTE=english.t('report.body.note');
// The timeline is drawn at two widths and CSS shows one: print and wide screens, or phones.
export const WIDE=700,NARROW=320;

const number=value=>numberFormat({maximumFractionDigits:3}).format(Number(value.toFixed(3)));
// dose-reports-1: a combination product's amount as on its pen, once per substance ("1.7 mg/1.7 mg"), never summed; `parts`
// is the report model's number of substances. A medicine of one substance is unchanged.
const doseText=(amount,unit,parts=1)=>Array(Math.max(1,parts)).fill(mg(number(amount),unit)).join('/');
const shortDay=(day,locale)=>dateFormat({timeZone:'UTC',day:'numeric',month:'short'},locale).format(new Date(day+'T12:00:00Z'));
const shortYear=(day,locale)=>dateFormat({timeZone:'UTC',day:'numeric',month:'short',year:'2-digit'},locale).format(new Date(day+'T12:00:00Z'));
const weekday=(day,locale)=>dateFormat({timeZone:'UTC',weekday:'long'},locale).format(new Date(day+'T12:00:00Z'));
export const rangeText=(from,to,{t}=english,locale)=>from===to?recapDate(from,locale):t('report.range',{from:from.slice(0,4)===to.slice(0,4)?shortDay(from,locale):recapDate(from,locale),to:recapDate(to,locale)});
const weightText=(kg,unit)=>amountWithUnit(kgToUnit(kg,unit).toFixed(1),unit);
const percentText=value=>`${value>0?'+':''}${Number(value.toFixed(1))===0?'0.0':value.toFixed(1)}%`;
const i18nFor=model=>model.i18n??english;
const spanText=(days,{tn})=>days<14?tn('counts.day',days):tn('counts.week',Math.floor(days/7));
// Every time in the report uses formatClock, as Overview, Plan and All entries do ("7:30 am").
const stamp=(at,settings)=>`${recapDate(localDate(at,settings.timezone),settings.locale)}, ${formatClock(at,settings)}`;
const clockText=(time,settings)=>formatClock(Date.parse(`2000-01-01T${time}:00Z`),{timezone:'UTC',time_format:settings.time_format,locale:settings.locale});
const metricLabel=(m,i18n)=>m.metric==='hrv'?i18n.t('report.metric.hrv',{type:m.type}):metricName(m.metric,i18n);
const metricValue=(metric,value,digits=0,i18n=english)=>metric==='sleep_hours'?sleepText(value,i18n):`${Number(value.toFixed(digits))} ${metric==='hrv'?'ms':'bpm'}`;

export const reportHeading=model=>{const {t}=i18nFor(model);return model.meds?.length===1?t('report.heading.one',{name:model.meds[0].label}):t('report.heading.many');};
// The page title names the period only, so a saved PDF gets a useful file name without the person's name.
export const reportTitle=(model,locale=i18nFor(model).locale)=>{const i18n=i18nFor(model);return model.error?i18n.t('report.label'):i18n.t('report.labelRange',{range:rangeText(model.period.from,model.period.to,i18n,locale)});};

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
  const {period}=model,i18n=i18nFor(model),{t}=i18n,locale=settings.locale,n=period.days.length,wide=width>=500,left=wide?112:2,right=width-(wide?8:2),plot=right-left,gutter=left-8;
  const x=time=>left+Math.min(1,Math.max(0,(time-period.start)/(period.end-period.start)))*plot,edge=i=>left+i/n*plot,index=new Map(period.days.map((day,i)=>[day,i]));
  const weekly=n>=WEEKLY_FROM_DAYS,bin=weekly?7:1,bins=Math.ceil(n/bin),center=b=>(edge(b*bin)+edge(Math.min(n,(b+1)*bin)))/2,binOf=day=>Math.floor(index.get(day)/bin);
  // Narrow: the line above a lane for its name, and below a lane with numbers the line for the lower one.
  const head=wide?0:16,foot=wide?0:12;
  const show=group=>!only||only===group,lanes=[],used=new Set(),spoken=[],add=(title,h,draw,{gap=8,foot=0,fill=null,short=title}={})=>lanes.push({title,short,h,draw,gap,foot,fill});
  const titled=(lines,y,h)=>wide?lines.map((text,i)=>label(text,0,(y+h/2+4+(i-(lines.length-1)/2)*13).toFixed(1))).join(''):label(lines[0],left,y-4);
  // Wide, the y numbers sit right-aligned at the top and bottom of the plot, with the lane's name centred
  // beside them. Narrow, they sit above and below the plot, so nothing is drawn over the values.
  const scale=(y,h,top,bottom)=>line(left,y,right,y)+line(left,y+h,right,y+h)+(wide?label(top,left-4,y+8,'end')+label(bottom,left-4,y+h,'end'):label(top,right,y-4,'end')+label(bottom,right,y+h+11,'end'));
  // A lane's title: `key` says the name (a value) with its unit. Wide, the whole title is cut to the
  // gutter; narrow, only the name is cut, where its upper number begins, so the unit always shows.
  const named=(name,top,key='',values={})=>{
    const text=value=>key?t(key,{...values,name:value}):value;
    return wide?[clip(text(name),gutter)]:[text(clip(name,plot-textWidth(top)-8-textWidth(text(''))))];
  };
  const many=model.meds.length>1;
  if(show('doses'))for(const med of model.meds){
    const rows=model.rows.filter(row=>row.key===med.key&&row.at>=period.start&&row.at<period.end);
    if(!rows.length)continue;
    spoken.push(many?t('report.timeline.spoken.medicineDoses',{name:med.label}):t('report.timeline.spoken.doses'));
    const bands=med.steps.flatMap((step,i)=>{
      const until=step.endAt??Math.min(period.asOf,step.lastAt+Math.max(1,med.gap??7)*DAY);
      if(until<=period.start||step.firstAt>=period.end)return [];
      const x1=x(step.firstAt),x2=Math.max(x1+2,x(until));
      return [{x1,x2,shade:i%2,text:doseText(step.dose,step.unit,step.parts),amount:Array(Math.max(1,step.parts??1)).fill(number(step.dose)).join('/')}];
    }),last=bands.at(-1),fits=(text,band)=>textWidth(text)+8<=band.x2-band.x1;
    // The last band is the current amount, so its label stays: in full, as the amount alone, or (narrow) above the band.
    const inside=band=>fits(band.text,band)?band.text:band===last&&fits(band.amount,band)?band.amount:'';
    const outside=!wide&&last&&!inside(last)?last.text:'',name=many?med.label:t('report.timeline.dose'),title=wide?wrapTitle(name,gutter):[clip(name,plot-(outside?textWidth(outside)+10:0))];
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
  // dose-reports-1: one medicine can have several level lines (CagriSema or Glemway), each then named.
  if(show('doses'))for(const level of model.levels){
    const many=model.meds.length>1||model.levels.length>1;
    const at=Math.min(model.levels.length,3)-1,top=Math.max(level.highest,.01),tick=levelTick(top,level.unit);
    spoken.push(many?t('report.timeline.spoken.medicineLevel',{name:level.label}):t('report.timeline.spoken.level'));
    // Wide with several medicines the name and "level, unit" are two lines; narrow, only a medicine's name is cut.
    // dose-enable-1b/1c: a name longer than the gutter wraps onto a second line (wrapTitle) instead, whatever the medicine:
    // "Semaglutide (CagriSema)", a long custom name; a name that fits is one line, as before.
    const title=wide?(many?[...wrapTitle(level.label,gutter),t('report.timeline.levelUnit',{unit:level.unit})]:[t('report.timeline.estLevel',{unit:level.unit})])
      :many?named(level.label,tick,'report.timeline.levelOf',{unit:level.unit}):named(t('report.timeline.estimatedLevel',{unit:level.unit}),tick);
    add(title,(wide?[84,64,48]:[110,84,72])[at],(y,h)=>{
      used.add('level');
      const sy=value=>y+h-value/top*(h-2),path=level.points.map((p,i)=>`${i?'L':'M'}${x(p.time).toFixed(1)} ${sy(p.level).toFixed(1)}`).join('');
      const first=x(level.points[0].time),last=x(level.points.at(-1).time);
      return scale(y,h,tick,'0')+`<path d="${path}L${last.toFixed(1)} ${y+h}L${first.toFixed(1)} ${y+h}z" fill="var(--series-0)" fill-opacity=".12" stroke="none"/><path d="${path}" fill="none" stroke="var(--series-0)" stroke-width="1.8" stroke-linejoin="round"/>`;
    },{foot,fill:FILL.level,short:wide&&many?[clip(level.label,gutter-34),t('report.timeline.levelUnit',{unit:level.unit})]:title});
  }
  if(show('weight')&&model.weight){
    const unit=settings.weight_unit??'kg',points=model.weight.points.map(p=>({day:p.day,value:kgToUnit(p.kg,unit)})),line7=model.weight.averages.map(a=>({day:a.day,value:a.kg==null?null:kgToUnit(a.kg,unit)}));
    const values=[...points.map(p=>p.value),...line7.map(a=>a.value).filter(v=>v!=null)];
    let low=Math.min(...values),high=Math.max(...values);if(high-low<1){const middle=(high+low)/2;low=middle-.5;high=middle+.5;}
    spoken.push(t('report.timeline.spoken.weight'));
    add(named(t('report.timeline.weight'),high.toFixed(1),'report.timeline.withUnit',{unit}),wide?58:84,(y,h)=>{
      used.add('weight');
      const sy=value=>y+3+(high-value)/(high-low)*(h-6),cx=day=>(edge(index.get(day))+edge(index.get(day)+1))/2,runs=[[]];
      for(const a of line7){if(a.value==null){if(runs.at(-1).length)runs.push([]);continue;}runs.at(-1).push(`${cx(a.day).toFixed(1)} ${sy(a.value).toFixed(1)}`);}
      const average=runs.filter(r=>r.length).map(r=>`M${r.join('L')}${r.length===1?'l0 0':''}`).join('');
      if(average)used.add('average');
      return scale(y,h,high.toFixed(1),low.toFixed(1))+points.map(p=>dot(cx(p.day),sy(p.value),n>120?1.3:2,'var(--muted)')).join('')+(average?`<path d="${average}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`:'');
    },{foot,fill:FILL.weight});
  }
  if(show('effects')&&model.effects){
    spoken.push(t('report.timeline.spoken.effects'));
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
    const [name,unit]=m.metric==='hrv'?[types?t('report.timeline.hrvType',{type:m.type}):t('report.timeline.hrv'),types&&wide?'':'ms']:m.metric==='resting_hr'?[t('report.timeline.restingHr'),'bpm']:[t('report.timeline.sleep'),'h'];
    spoken.push(metricLabel(m,i18n));
    add(named(name,tick(high),unit?'report.timeline.withUnit':'',{unit}),wide?26:72,(y,h)=>{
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
    const gx=edge(i),text=n>300?shortYear(period.days[i],locale):shortDay(period.days[i],locale),end=gx+textWidth(text)>width;
    // Narrow, a date line stays inside the lanes, so it crosses no name or number.
    grid+=wide?line(gx,4,gx,bottom,faint):placed.map(lane=>line(gx,lane.y,gx,lane.y+lane.h,faint)).join('');
    if(!end)axis+=label(text,gx.toFixed(1),bottom+14);
  }
  // In a low lane a name of two lines leaves room for the numbers beside it.
  const body=placed.map(lane=>titled(lane.h<40?lane.short:lane.title,lane.y,lane.h)+lane.draw(lane.y,lane.h)).join('');
  return {used,spoken,height,svg:`<svg class="report-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${e(t('report.timeline.label',{range:rangeText(period.from,period.to,i18n,locale),items:spoken.join(', ')}))}">${grid}${body}${axis}</svg>`};
}
const symbol=shape=>`<svg class="report-symbol" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">${shape}</svg>`;
const bar=h=>symbol(`<rect x="5" y="${12-h}" width="6" height="${h}" fill="var(--text)"/>`);
const dashed='stroke="var(--muted)" stroke-width="1.4" stroke-dasharray="4 3"';
// Each mark with the catalog key of its words: the dose states, and the severities as Settings and Recap name them.
const KEY=[['taken','report.status.taken',symbol(dot(8,6,2.6))],['missed','report.status.missed',symbol(dot(8,6,2.8,'var(--paper)','var(--text)'))],['skipped','report.status.skipped',symbol(cross(8,6))],['moved','report.status.moved',symbol(square(5,6,2.8,true)+square(12,6,2.8,false))],
  ['level','report.key.level',symbol('<path d="M0 10C4 2 6 2 8 4S13 9 16 10" fill="none" stroke="var(--series-0)" stroke-width="1.8"/>')],['weight','report.key.weighIn',symbol(dot(8,6,2,'var(--muted)'))],['average','report.key.average',symbol(line(0,6,16,6,'stroke="var(--text)" stroke-width="2"'))],
  ['severity0','values.severity.unknown',symbol('<rect x="5" y="9" width="6" height="3" fill="var(--muted)"/>')],['severity1','values.severity.mild',bar(SEVERITY_HEIGHT[1])],['severity2','values.severity.moderate',bar(SEVERITY_HEIGHT[2])],['severity3','values.severity.severe',bar(SEVERITY_HEIGHT[3])],
  ['value','report.key.dailyValue',symbol(dot(8,6,1.8))],['week','report.key.weeklyAverage',symbol(dot(8,6,1.8))],['off','report.key.off',symbol(diamond(8,6,3,false))],['far','report.key.far',symbol(diamond(8,6,3.4,true))],['normal','report.key.normal',symbol(line(0,6,16,6,dashed))],['seven','report.key.seven',symbol(line(0,6,16,6,dashed))]];
// The key of a drawing has only what that drawing used, so a phone's row group gets its own part.
export function renderKeyFor(used,model,settings,{group=false}={}){
  const {t,tn}=i18nFor(model);
  const items=KEY.filter(([key])=>used.has(key)).map(([,text,shape])=>`<span>${shape}${e(t(text))}</span>`).join('');
  const notes=[used.has('level')?t('report.level.note'):'',used.has('weekly')?t(group?'report.key.weekGroup':'report.key.weekly'):'',used.has('dense')?t('report.key.dense'):'',
    used.has('more')?tn('report.key.moreEffects',model.effects.rows.length-EFFECT_ROWS):''].filter(Boolean).join(' ');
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
// footer: the footer's text as the sheet says it (English by default).
export function pageOneSpace({title,made,note,medicines,tiles,key,footer=`${REPORT_FOOTER} ${REPORT_MADE}`},paper){
  const {width,height}=PAPERS[paper],px=width*MM,lines=html=>[...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(m=>plain(m[1])).filter(Boolean);
  // The header's two blocks stand side by side unless the longer lines leave no room for that.
  const small=lines(made),attribution=lines(title).slice(2),left=Math.max(...lines(title).map((text,i)=>textPx(text,i>1?SMALL:10*PT))),right=Math.max(...small.map(text=>textPx(text,SMALL)));
  const heading=24+16*PT*1.35+10*PT*1.4+8+attribution.reduce((sum,text)=>sum+textLines(text,px,SMALL)*SMALL_LINE+2,0),side=4+small.length*(SMALL_LINE+2);
  const header=(left+24+right>px?heading+8+side:Math.max(heading,side))+13;
  const noted=note?6*PT+8*PT+2+(1+textLines(note,px-16*PT-2,9*PT))*9*PT*1.4:0;
  const bottom=6*PT+textLines(footer,px,SMALL)*SMALL_LINE;
  const used=header+noted+(medicines?12*PT+tablePx(medicines,px):0)+(tiles?tilesPx(tiles,px):0)+8*PT+12*PT*1.4+4*PT+keyPx(key,px)+bottom;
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
// Weekday names follow the locale. Without one, and in British English, they are these fixed names.
const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],A_SUNDAY='2026-11-29';
const weekdayName=(index,locale)=>!locale||locale===LOCALE?WEEKDAYS[index]:weekday(addDays(A_SUNDAY,index),locale);
export function scheduleText(plan,settings,i18n=english){
  const {t,tn}=i18n,locale=settings.locale,time=clockText(plan.local_time,settings),away=plan.timezone&&plan.timezone!==settings.timezone,zone=away?readableZone(plan.timezone):'';
  const days=()=>listFormat({style:'long',type:'conjunction'},locale).format([...plan.weekdays].sort((a,b)=>(a+6)%7-(b+6)%7).map(i=>weekdayName(i,locale)));
  const rule=plan.rule==='interval'?(plan.interval_days%7===0?tn('report.schedule.everyWeekday',plan.interval_days,{weekday:weekday(plan.start_date,locale)}):tn('counts.everyDays',plan.interval_days)):
    plan.rule==='weekdays'?t('report.schedule.weekdays',{days:days()}):tn('report.schedule.dates',plan.dates.length);
  return away?t('report.schedule.atZone',{rule,time,zone}):t('report.schedule.at',{rule,time});
}
// What the plan itself says about the dose: the amount now and every later step.
function planDose(plan,today,unit,{t},locale,parts=1){
  const steps=plan.steps??[],now=[...steps].reverse().find(s=>s.from_date<=today)?.dose??plan.dose;
  return {now:doseText(now,unit,parts),later:steps.filter(s=>s.from_date>today).map(s=>t('report.plan.doseFrom',{dose:doseText(s.dose,unit,parts),date:recapDate(s.from_date,locale)}))};
}
const untilText=(plan,settings,now,{t,tn})=>[plan.valid_from_at&&Date.parse(plan.valid_from_at)>now?t('report.plan.validFrom',{date:recapDate(localDate(Date.parse(plan.valid_from_at),plan.timezone),settings.locale)}):'',
  plan.valid_until_at?t('report.plan.until',{date:recapDate(localDate(Date.parse(plan.valid_until_at),plan.timezone),settings.locale)}):'',plan.end_date?t('report.plan.until',{date:recapDate(plan.end_date,settings.locale)}):'',plan.max_count?tn('report.plan.inAll',plan.max_count):''].filter(Boolean).join(', ');
// dose-reports-1: under CagriSema or Glemway its substances, by their names ("Semaglutide and Cagrilintide").
const medicineName=(med,dose='',locale)=>{const substance=med.substance?.name??(med.ingredients?listFormat({style:'long',type:'conjunction'},locale).format(med.ingredients):undefined);return `<strong>${e(keepMg(med.label))}${dose}</strong>${substance&&substance!==med.label?`<span class="fine">${e(keepMg(substance))}</span>`:''}`;};
const partsOf=med=>med.parts?.length??1;

function medicinesTable(model,settings){
  const {period}=model,i18n=i18nFor(model),{t,tn}=i18n;
  if(!model.meds.length)return '';
  const heads=(period.current?['report.medicines.medicine','report.medicines.schedule','report.medicines.onDose','report.medicines.last','report.medicines.next']:['report.medicines.medicine','report.medicines.onDose','report.medicines.last']).map(key=>t(key));
  return `<div class="report-medicines">${table(heads,model.meds.map(med=>{
    const dose=med.last?` ${doseText(med.last.jab.dose,med.unit,partsOf(med))}`:'',step=med.step;
    const on=step?`${e(spanText(dateDistance(step.from,period.to)+1,i18n))}<span class="fine">${e(tn('report.medicines.since',step.doses.length,{date:recapDate(step.from,settings.locale)}))}</span>`:e(t('report.medicines.noDose'));
    const last=med.last?e(stamp(med.last.at,settings)):e(t('report.medicines.noneLogged'));
    const schedule=med.plans.length?med.plans.map(plan=>e(scheduleText(plan,settings,i18n))).join('<br>'):e(t('report.plan.none'));
    const next=med.next?`${doseText(med.next.dose,med.unit,partsOf(med))}<span class="fine">${e(stamp(med.next.at,settings))}</span>`:e(t('report.medicines.nonePlanned'));
    return period.current?[medicineName(med,dose,settings.locale),schedule,on,last,next]:[medicineName(med,dose,settings.locale),on,last];
  }))}</div>`;
}
function summaryTiles(model,settings){
  const {period,weight,effects,body,counts}=model,unit=settings.weight_unit??'kg',tiles=[],i18n=i18nFor(model),{t,tn}=i18n,locale=settings.locale;
  if(model.rows.length){
    const other=[counts.skipped?tn('report.tiles.skipped',counts.skipped):'',counts.moved?tn('report.tiles.moved',counts.moved):'',counts.missed?tn('report.tiles.notLogged',counts.missed):''].filter(Boolean).join(', ');
    tiles.push(fact(t('report.tiles.doses'),e(tn('report.tiles.taken',counts.taken)),e(other||t('report.tiles.noneOther'))));
  }
  if(effects){
    const weeks=e(t(period.days.length<=28?'report.tiles.inPeriod':'report.tiles.lastFourWeeks'));
    const days=n=>e(tn('counts.day',n));
    tiles.push(effects.recentDays?fact(t('report.tiles.effects'),days(effects.recentDays),weeks,e(effects.recent.slice(0,3).map(row=>`${row.label} ${row.days}`).join(', '))):fact(t('report.tiles.effects'),days(0),weeks,e(tn('report.tiles.wholePeriod',effects.days.size))));
  }
  if(weight){
    // The start of the weight change by its rule: one whole sentence each.
    const f=weight.facts,since={first_dose:'report.tiles.sinceFirstDose',first_weigh_in:'report.tiles.sinceFirstWeighIn',chosen_date:'report.tiles.sinceChosen'}[f.start_rule];
    tiles.push(fact(t('report.tiles.weight'),weightText(f.last.kg,unit),recapDate(weight.last.day,locale),
      f.sinceFirst==null?'':e(t(since,{change:formatWeightChange(f.sinceFirst,unit),percent:percentText(f.percent),date:recapDate(f.start_date,locale)})),
      weight.perWeek==null?'':e(t('report.tiles.perWeek',{change:formatWeightChange(weight.perWeek,unit)})),
      f.currentBMI==null?'':e(f.startBMI==null||f.first===f.last?t('report.tiles.bmi',{bmi:f.currentBMI.toFixed(1)}):t('report.tiles.bmiStart',{bmi:f.currentBMI.toFixed(1),start:f.startBMI.toFixed(1)}))));
  }
  if(body){
    const s=body.latest.signals,status=bodyStatusText(s,i18n),lines=[],value=(metric,signal)=>metricValue(metric,signal.value,0,i18n);
    if(usableSignal(s.hrv))lines.push(s.hrv.baseline_values>=3?t('report.tiles.hrvNormal',{value:value('hrv',s.hrv),normal:s.hrv.baseline_7d.toFixed(0)}):t('report.tiles.hrv',{value:value('hrv',s.hrv)}));
    if(usableSignal(s.resting_hr))lines.push(s.resting_hr.baseline_values>=3?t('report.tiles.restingHrNormal',{value:value('resting_hr',s.resting_hr),normal:s.resting_hr.baseline_7d.toFixed(0)}):t('report.tiles.restingHr',{value:value('resting_hr',s.resting_hr)}));
    if(usableSignal(s.sleep_hours))lines.push(t('report.tiles.sleep',{value:value('sleep_hours',s.sleep_hours)}));
    tiles.push(fact(t('report.tiles.body',{date:shortDay(body.latest.day,locale)}),e(status.word),...lines.map(e)));
  }
  return tiles.length?`<dl class="report-tiles">${tiles.join('')}</dl>`:'';
}
function planSection(model,settings){
  const {period}=model;if(!period.current||!model.meds.some(med=>med.plans.length))return '';
  const i18n=i18nFor(model),{t}=i18n;
  const rows=model.meds.flatMap(med=>(med.plans.length?med.plans:[null]).map(plan=>{
    const route=e(routeLabel(med.route,i18n));
    if(!plan)return [medicineName(med,'',settings.locale),route,e(t('report.plan.none')),'',''];
    const dose=planDose(plan,period.today,med.unit,i18n,settings.locale,partsOf(med)),until=untilText(plan,settings,period.now,i18n);
    return [medicineName(med,'',settings.locale),route,e(scheduleText(plan,settings,i18n))+(until?`<span class="fine">${e(until)}</span>`:''),dose.now,dose.later.map(e).join('<br>')];
  }));
  if(!rows.length)return '';
  const heads=['report.plan.medicine','report.plan.route','report.plan.schedule','report.plan.dose','report.plan.changes'].map(key=>t(key)),drop=rows.every(row=>!row[4])?4:5;
  return table(heads.slice(0,drop),rows.map(row=>row.slice(0,drop)));
}
const STATUS={taken:'report.status.taken',skipped:'report.status.skipped',missed:'report.status.missed'};
// The clock times of one line: one time, or the span from the earliest to the latest. The span
// starts after the longest stretch of the day without a dose, so it may run past midnight. Up to
// three doses far from the usual time (outside the 6 hours that hold the others) are named by date.
const SPAN_MINUTES=360,ODD_DOSES=3;
export function clockSpan(rows,settings,{t}=english){
  const times=rows.map(row=>{const p=localParts(row.at,settings.timezone);return {row,minute:Number(p.hour)*60+Number(p.minute)};});
  const clock=time=>formatClock(time.row.at,settings),after=(a,b)=>(b-a+1440)%1440;
  const span=list=>{
    const sorted=[...new Map(list.map(time=>[time.minute,time])).values()].sort((a,b)=>a.minute-b.minute);
    if(sorted.length===1)return t('report.clock.at',{time:clock(sorted[0])});
    let start=0,widest=-1;
    sorted.forEach((time,i)=>{const free=after(sorted[(i+sorted.length-1)%sorted.length].minute,time.minute);if(free>widest){widest=free;start=i;}});
    return t('report.clock.between',{from:clock(sorted[start]),to:clock(sorted[(start+sorted.length-1)%sorted.length])});
  };
  if(times.length>3){
    const usual=[...new Set(times.map(time=>time.minute))].map(from=>times.filter(time=>after(from,time.minute)<=SPAN_MINUTES)).reduce((best,list)=>list.length>best.length?list:best,[]);
    const odd=times.filter(time=>!usual.includes(time));
    if(odd.length&&odd.length<=ODD_DOSES&&usual.length>=3*odd.length)return t('report.clock.usually',{span:span(usual),others:odd.map(time=>t('report.clock.dayAt',{date:recapDate(time.row.day,settings.locale),time:clock(time)})).join(', ')});
  }
  return span(times);
}
const everyText=(days,{t,tn})=>days===1?t('report.interval.daily'):days===7?t('report.interval.weekly'):tn('counts.everyDays',days);
// The usual interval of one line, with its range when the gaps differ, and the doses a day when not one.
export function intervalText({rows,days,gaps},i18n=english){
  const {t}=i18n,perDay=days.map(day=>rows.filter(row=>row.day===day).length),low=Math.min(...perDay),high=Math.max(...perDay);
  const daily=high===1?'':low===high?t('report.interval.perDay',{doses:high}):t('report.interval.perDayRange',{low,high});
  if(!gaps.length)return daily;
  const least=Math.min(...gaps),most=Math.max(...gaps),sorted=[...gaps].sort((a,b)=>a-b),middle=sorted[Math.floor((sorted.length-1)/2)];
  const every=least===most?(daily&&least===1?'':everyText(least,i18n)):t('report.interval.apart',{every:everyText(middle,i18n),least,most});
  return [every,daily].filter(Boolean).join(', ');
}
// Every site of one line in the order first used, with its number of doses where one came back.
function siteText(rows,i18n){
  const counts=new Map();for(const row of rows){const site=row.oral?routeLabel('By mouth',i18n):row.site;counts.set(site,(counts.get(site)??0)+1);}
  if(counts.size===1){const [site]=counts.keys();return site;}
  const once=[...counts.values()].every(n=>n===1);
  return [...counts].map(([site,n])=>{const name=site||i18n.t('report.doses.siteNotRecorded');return once?name:`${name} ${n}`;}).join(', ');
}
function doseStatus(group,period,settings,{t,tn}){
  const [first]=group.rows,single=group.rows.length===1,locale=settings.locale;
  if(group.kind==='moved')return e(t('report.doses.movedTo',{time:stamp(first.movedTo,settings)}));
  const parts=[t(STATUS[group.kind])];
  if(group.after!=null)parts.push(tn('report.doses.after',group.after));
  for(const row of group.rows)if(row.movedFrom)parts.push(single?t('report.doses.movedFrom',{date:recapDate(row.movedFrom,locale)}):t('report.doses.dayMovedFrom',{day:recapDate(row.day,locale),date:recapDate(row.movedFrom,locale)}));
  const noted=group.rows.filter(row=>row.noted).length,fine=[group.open==null?'':tn('report.doses.open',group.open,{date:recapDate(period.to,locale)}),noted?tn('report.doses.noted',noted):''].filter(Boolean);
  return e(parts.join(', '))+fine.map(text=>`<span class="fine">${e(text)}</span>`).join('');
}
function doseRows(model,settings,names){
  if(!model.groups.length)return '';
  const i18n=i18nFor(model),{t}=i18n,site=model.groups.some(group=>group.rows.some(row=>row.site||row.oral));
  const heads=['report.doses.dates','report.doses.medicine','report.doses.amount','report.doses.doses','report.doses.interval','report.doses.sites','report.doses.status'].map(key=>t(key));
  const rows=model.groups.map(group=>{
    // dose-reports-1: a line of CagriSema and Glemway doses together is named by its product (report.js doseGroups).
    const {rows,from,to}=group,name=new Set(rows.map(row=>row.medication_id)).size>1?group.label:names(group)??group.label;
    const dates=rows.length===1?e(stamp(rows[0].at,settings)):`${e(rangeText(from,to,i18n,settings.locale))}<span class="fine">${e(clockSpan(rows,settings,i18n))}</span>`;
    return [dates,e(keepMg(name)),doseText(group.dose,group.unit,group.parts),String(rows.length),e(intervalText(group,i18n)),group.kind==='taken'?e(keepMg(siteText(rows,i18n))):'',doseStatus(group,model.period,settings,i18n)];
  });
  const keep=row=>site?row:row.filter((_,i)=>i!==5);
  return table(keep(heads),rows.map(keep))+(model.groups.some(group=>group.rows.length>1)?`<p class="fine">${i18n.th('report.doses.groupsNote')}</p>`:'');
}
function stepsSection(model,settings){
  if(!model.steps.length)return '';
  const unit=settings.weight_unit??'kg',many=model.meds.length>1,weight=model.steps.some(s=>s.weight!=null),effects=!!model.effects||model.steps.some(s=>s.effectDays),i18n=i18nFor(model),{t}=i18n;
  const heads=[...(many?[t('report.amounts.medicine')]:[]),t('report.amounts.dose'),t('report.amounts.range'),t('report.amounts.doses'),...(weight?[t('report.amounts.weightChange')]:[]),...(effects?[t('report.amounts.effectDays')]:[])];
  return table(heads,model.steps.map(step=>[...(many?[e(keepMg(step.label))]:[]),doseText(step.dose,step.unit,step.parts),e(rangeText(step.from,step.doses.at(-1).day,i18n,settings.locale)),String(step.doses.length),
    ...(weight?[step.weight==null?e(t('report.amounts.notEnough')):e(formatWeightChange(step.weight,unit))]:[]),...(effects?[String(step.effectDays)]:[])]))+`<p class="fine">${[i18n.th('report.amounts.note'),weight?i18n.th('report.amounts.weightNote'):'',effects?i18n.th('report.amounts.effectsNote'):''].filter(Boolean).join(' ')}</p>`;
}
// The level and the weight are drawn on the timeline only (18a); their sections say the numbers.
function levelSection(model,settings){
  const {th}=i18nFor(model),strong={b:html=>`<strong>${html}</strong>`};
  return model.levels.map(level=>{
    const {period}=model,s=level.substance,time=stamp(period.asOf,settings),amount=value=>mg(levelText(value,s),level.unit);
    const now=level.percent==null?th('report.level.now',strong,{time,level:amount(level.level)}):th('report.level.nowPercent',strong,{time,level:amount(level.level),percent:level.percent.toFixed(0)});
    return `<div class="report-level">${model.levels.length>1?`<h4>${e(keepMg(level.label))}</h4>`:''}<p>${now} ${th('report.level.average',{},{level:amount(level.average)})} ${th('report.level.highest',{},{level:amount(level.highest)})}</p>${s.warning?`<p class="fine">${e(s.warning)}</p>`:''}</div>`;
  }).join('')+(model.levels.length?`<p class="fine">${th('report.level.note')} ${th('report.level.calculated')}</p>`:'');
}
function weightSection(model,settings){
  const w=model.weight;if(!w)return '';
  const unit=settings.weight_unit??'kg',locale=settings.locale,{t,tn}=i18nFor(model);
  return `<dl class="report-facts">${[
    fact(t('report.weight.start'),weightText(w.first.kg,unit),recapDate(w.first.day,locale)),
    w.days.length>1?fact(t('report.weight.end'),weightText(w.last.kg,unit),recapDate(w.last.day,locale)):'',
    w.change==null?'':fact(t('report.weight.change'),e(formatWeightChange(w.change,unit)),percentText(w.percent)),
    w.average.kg==null?'':fact(t('report.weight.average'),weightText(w.average.kg,unit),e(t('report.weight.coverage',{count:w.average.count}))),
    fact(t('report.weight.weighIns'),e(tn('counts.day',w.days.length))),
  ].join('')}</dl>`;
}
// "dose day (2), day 3 (1)": the days after a dose with their numbers of days, per medicine when there are several.
function afterText(row,{t}){
  return row.after.filter(a=>a.counts.length).map(a=>{
    let counts=a.counts,more=false;
    if(counts.length>8){counts=[...counts].sort((x,y)=>y[1]-x[1]||x[0]-y[0]).slice(0,8).sort((x,y)=>x[0]-y[0]);more=true;}
    const listed=counts.map(([day,n])=>day===0?t('report.effects.doseDay',{count:n}):t('report.effects.dayAfter',{day,count:n})).join(', '),days=more?t('report.effects.otherDays',{days:listed}):listed;
    return row.after.length>1?t('report.effects.byMedicine',{name:a.label,days}):days;
  }).join('; ');
}
function effectsSection(model){
  if(!model.effects)return '';
  const i18n=i18nFor(model),{t}=i18n,after=model.effects.rows.map(row=>afterText(row,i18n)),any=after.some(Boolean);
  const heads=[t('report.effects.effect'),t('report.effects.days'),t('report.effects.strongest'),...(any?[t('report.effects.after')]:[])];
  return table(heads,model.effects.rows.map((row,i)=>[e(keepMg(row.label)),String(row.days.size),row.strongest?e(severityLabel(row.strongest,i18n)):e(t('report.effects.notRecorded')),...(any?[e(after[i])]:[])]));
}
const lower=text=>text.charAt(0).toLowerCase()+text.slice(1);
// Each check-in question by its name, and its answers as Recap says them ("Felt good on 3 days"), the later ones in lower case.
function feelingsSection(model){
  const i18n=i18nFor(model),{t}=i18n;
  return model.feelings.length?table([t('report.feelings.rating'),t('report.feelings.days'),t('report.feelings.answers')],model.feelings.map(row=>[e(checkInRowLabel(row.key,i18n)),String(row.recorded),
    e(answerClauses({key:row.key,phrases:row.counts.map(c=>c.phrase),counts:row.counts.map(c=>c.days)},i18n).map((text,i)=>i?lower(text):text).join(', '))])):'';
}
function bodySection(model){
  const b=model.body;if(!b)return '';
  const i18n=i18nFor(model),{t,th,tn}=i18n,value=(metric,number,digits)=>metricValue(metric,number,digits,i18n);
  const off=m=>!(m.off+m.far)?t('report.body.none'):m.metric==='sleep_hours'?(m.far?tn('report.body.under7Under5',m.off+m.far,{far:m.far}):tn('report.body.under7',m.off+m.far))
    :[m.off?tn(m.metric==='hrv'?'report.body.low':'report.body.high',m.off):'',m.far?tn(m.metric==='hrv'?'report.body.veryLow':'report.body.veryHigh',m.far):''].filter(Boolean).join(', ');
  const normal=m=>{if(m.metric==='sleep_hours')return '';const p=m.points.findLast(p=>p.normal!=null);return e(p?value(m.metric,p.normal,1):t('report.body.needs'));};
  const rows=b.metrics.map(m=>[e(metricLabel(m,i18n)),e(t('report.body.daysOf',{count:m.count,days:model.period.days.length})),e(value(m.metric,m.mean,1)),e(t('report.body.range',{low:value(m.metric,m.min),high:value(m.metric,m.max)})),normal(m),e(off(m))]);
  const items=[['report.body.statusGood',b.counts.good],['report.body.statusWatch',b.counts.watch],['report.body.statusStrain',b.counts.strain]].filter(([,n])=>n).map(([key,n])=>tn(key,n)).join(', ');
  const status=items?`<p>${th('report.body.status',{b:html=>`<strong>${html}</strong>`},{items})}</p>`:'';
  const heads=['report.body.measurement','report.body.days','report.body.average','report.body.lowestHighest','report.body.normal','report.body.off'].map(key=>t(key));
  return table(heads,rows)+status+`<p class="fine">${th('report.body.note')}${b.sdnn?' '+th('wellness.sdnnNote'):''}</p>`;
}
function notesSection(model,settings){
  return model.notes.length?`<dl class="report-notes">${model.notes.map(n=>`<div><dt>${e(n.at==null?recapDate(n.day,settings.locale):stamp(n.at,settings))} · ${e(keepMg(n.title))}${n.dose==null?'':` ${doseText(n.dose,n.unit,n.parts)}${n.site?` · ${e(keepMg(n.site))}`:''}`}</dt><dd class="notes">${e(keepMg(n.text.trim()))}</dd></div>`).join('')}</dl>`:'';
}
// The space between the two lines counts in print, where report.css sets them on one line.
const reportFooter=({th})=>`<div class="report-footer"><p>${th('report.footer.estimate')}</p> <p>${th('report.footer.made')}</p></div>`;
const privateText=(attribute,title,text,tag)=>{const value=text.trim();return `<${tag} ${attribute}${value?'':' hidden'}>${title?`<h3>${title}</h3>`:''}<p class="${title?'notes':'report-name'}">${e(value)}</p></${tag}>`;};

export function renderReportSheet(data,model,state,{now=Date.now()}={}){
  if(model.error)return `<article class="report-sheet" id="report-sheet"><p role="status">${e(model.error)}</p></article>`;
  const {period}=model,settings=data.settings,locale=settings.locale,i18n=i18nFor(model),{t,th}=i18n,names=row=>data.choices?.find(m=>m.id===row.medication_id)?.name;
  const title=`<p class="report-brand">${BRAND.logo}<span>${th('report.brand',{},{name:BRAND.name})}</span></p><h2>${e(keepMg(reportHeading(model)))}</h2><p><strong>${e(rangeText(period.from,period.to,i18n,locale))}</strong> <span class="report-self">${period.key==='custom'?'':`${e(period.label)} · `}${th('report.selfReported')}</span></p>${titleLines(data,valueSources(data,model.sources))}`;
  const made=`${privateText('data-report-name','',state.name,'div')}<p class="fine">${e(t('report.generated',{time:stamp(now,settings),zone:shortZone(now,settings.timezone)}))}</p><p class="fine">${e(t('report.timesIn',{zone:readableZone(settings.timezone)}))}</p>`;
  const medicines=medicinesTable(model,settings),tiles=summaryTiles(model,settings),wide=renderTimeline(model,settings,{width:WIDE}),key=renderKeyFor(wide.used,model,settings);
  // Print draws the timeline as tall as page 1 has room for, once for each paper; report.css shows the right one.
  const footer=`${t('report.footer.estimate')} ${t('report.footer.made')}`;
  const fills=wide.svg?Object.keys(PAPERS).map(paper=>{const space=pageOneSpace({title,made,note:state.note.trim(),medicines,tiles,key,footer},paper);return {paper,space,...renderTimeline(model,settings,{width:WIDE,fill:Math.max(1,space)})};}).filter(({space,height})=>space>=height*SMALLEST):[];
  // With too little room on page 1 the timeline keeps its own size, one graph per row group: those that fit stay on
  // page 1, the others and the details follow on the next pages.
  const over=wide.svg&&fills[0]?.paper!=='letter',printed=fills.map(({paper})=>` report-fill-${paper}`).join('')+(over?' report-over':'');
  const drawings=fills.map(({paper,svg})=>[paper,svg]).concat(over?[['over',TIMELINE_GROUPS.map(only=>renderTimeline(model,settings,{width:WIDE,only}).svg).join('')]]:[]);
  const timeline=wide.svg?`<figure class="report-timeline"><figcaption><h3>${th('report.timeline.title')}</h3></figcaption><div class="report-wide report-drawing">${wide.svg}</div>${drawings.map(([name,svg])=>`<div class="report-print report-print-${name}">${svg}</div>`).join('')}<div class="report-wide">${key}</div><div class="report-narrow">${narrowTimeline(model,settings)}</div></figure>`:'';
  const summary=`<section class="report-summary${printed}"><header class="report-header"><div class="report-title">${title}</div>
    <div class="report-made">${made}</div></header>
    ${privateText('data-report-note',th('report.noteTitle'),state.note,'section')}${medicines}${tiles}${timeline}${model.empty?`<p role="status">${th('report.empty')}</p>`:''}${reportFooter(i18n)}</section>`;
  const details=section('plan',t('report.section.plan'),planSection(model,settings))+section('doses',t('report.section.doses'),doseRows(model,settings,names))+section('amounts',t('report.section.amounts'),stepsSection(model,settings))+
    section('level',t('report.section.level'),levelSection(model,settings))+section('weight',t('report.section.weight'),weightSection(model,settings))+section('effects',t('report.section.effects'),effectsSection(model))+
    section('feelings',t('report.section.feelings'),feelingsSection(model))+section('body',t('report.section.body'),bodySection(model))+section('notes',t('report.section.notes'),notesSection(model,settings));
  return `<article class="report-sheet" id="report-sheet" aria-label="${th('report.label')}">${summary}${details?`<div class="report-details">${details}${reportFooter(i18n)}</div>`:''}</article>`;
}
export function reportMedicines(model){
  const {th}=i18nFor(model),legend=`<legend>${th('report.options.medicines')}</legend>`;
  return model.choices.length?`${legend}${model.choices.map(c=>`<label class="report-check"><input type="checkbox" data-report-field="medicine" value="${e(c.key)}"${c.selected?' checked':''}><span>${e(keepMg(c.label))}</span></label>`).join('')}`:`${legend}<p class="fine">${th('report.options.noDoses')}</p>`;
}
export function renderReportOptions(model,state){
  const i18n=i18nFor(model),{th}=i18n,optional=`<span class="muted">${th('report.options.optional')}</span>`;
  return `<section class="panel report-options" aria-labelledby="report-options-title"><h2 id="report-options-title">${th('report.options.title')}</h2>
    <label>${th('report.options.period')}<select data-report-field="period">${REPORT_PERIODS.map(([key])=>`<option value="${key}"${key===state.period?' selected':''}>${e(periodName(key,i18n))}</option>`).join('')}</select></label>
    <div class="form-grid" data-report-dates${state.period==='custom'?'':' hidden'}><label>${th('report.options.from')}<input type="date" data-report-field="from" value="${e(state.from)}"></label><label>${th('report.options.to')}<input type="date" data-report-field="to" value="${e(state.to)}"></label></div>
    <p class="form-error" role="alert" data-report-error>${e(model.error)}</p>
    <fieldset data-report-medicines>${reportMedicines(model)}</fieldset>
    <label class="report-check"><input type="checkbox" data-report-field="notes"${state.notes?' checked':''} aria-describedby="report-notes-help"><span>${th('report.options.notes')}</span></label><p class="fine" id="report-notes-help">${th('report.options.notesHelp')}</p>
    <label>${th('report.options.name')} ${optional}<input type="text" data-report-field="name" value="${e(state.name)}" maxlength="${NAME_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="report-private"></label>
    <label>${th('report.options.note')} <span class="muted">${th('report.options.noteHint',{},{length:NOTE_LENGTH})}</span><textarea data-report-field="note" rows="3" maxlength="${NOTE_LENGTH}" autocomplete="off" aria-describedby="report-private">${e(state.note)}</textarea></label>
    <p class="fine" id="report-private">${th('report.options.private')}</p>
    <button type="button" class="primary full" data-report-print${model.error?' disabled':''}>${th('report.options.print')}</button>
    <p class="fine">${th('report.options.printHelp')}</p></section>`;
}
// Where the report was opened from, and where its back link goes: #report from Settings, #report/plan
// from Plan, and #report/recap/from/to from Recap with the dates Recap showed. From Settings the page
// stands under the Settings menu with Report open, so it has no back link (Daniel 60776).
const ORIGINS=Object.freeze({recap:['#recap','report.back.recap'],plan:['#plan','report.back.plan']});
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
  const [back,text]=ORIGINS[state.origin]??[],{th}=i18nFor(model);
  return `<div class="report-page"><header class="page-heading"><div><h1>${th('report.title')}</h1>${back?`<p class="muted"><a href="${back}">${th(text)}</a></p>`:''}</div></header><div class="report-layout">${renderReportOptions(model,state)}${renderReportSheet(data,model,state,{now})}</div></div>`;
}
// The Settings section, on its own tab (19a). The menu's Report link opens the report itself (settingsHref),
// so this panel only keeps the tab in the owner's list. Settings passes its translator (English without one).
export const reportSettings=({th}=english)=>`<section class="panel settings-report"><h2>${th('report.title')}</h2><p>${th('report.settings.summary',{link:html=>`<a href="#report">${html}</a>`})}</p></section>`;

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
    retitle(reportTitle(model,data.settings.locale));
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
