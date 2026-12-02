import { amountWithUnit, endpointDatesFit, escapeHTML as e } from './chart.js';
import { formatTime, formatDay, formatClock, dateFormat, numberFormat } from './time.js';
import { wallInstant } from './planner.js';
import { dayWeights, sevenDayAverage, dailyAverages, weightDate, compareWeights, kgToUnit, medicationOf } from './logs.js';
import { withEffectiveWeights } from './daily-metrics.js';
import { entrySettings, shortZone } from './entry-time.js';
import { translate } from './i18n/translate.js';
import { CHART } from './i18n/en/chart.js';

// The weight chart, its readout, key and pointer handling: the Weight page, Wellness and the AI
// chart (mcp-ui/charts.js) draw the same markup. This module reaches no other part of the catalog,
// so the AI chart inlines these few texts only. A viewer's translator comes as data.i18n.
const ENGLISH=translate('en',CHART,'en-GB',CHART);
const chartText=data=>data?.i18n??ENGLISH;
const number=(v,locale)=>numberFormat({maximumFractionDigits:3},locale).format(Number(v.toFixed(3)));
const medName=(data,id)=>data.choices.find(m=>m.id===id)?.name??id;
export const logStamp=(at,settings,now)=>`${formatDay(at,settings,now)}, ${formatClock(at,settings)}`;
function weightChartGeometry(data,width=350,height=202) {
  data=withEffectiveWeights(data);
  const weights=[...(data.weights??[])].sort((a,b)=>compareWeights(a,b,data.settings.timezone));
  const unit=data.settings.weight_unit??'kg',values=weights.map(w=>kgToUnit(w.kg,unit));
  const times=weights.map(w=>w.date_only?wallInstant(w.entry_date,'12:00',data.settings.timezone):Date.parse(w.occurred_at));
  const start=Math.min(...times),end=Math.max(...times),min=Math.min(...values)-.5,max=Math.max(...values)+.5;
  const x=t=>end===start?(width+42)/2:58+(t-start)/(end-start)*(width-74),y=v=>16+(max-v)/(max-min)*(height-74);
  return {weights,unit,values,times,start,end,min,max,x,y};
}
// Keep entry identity, including coincident points, rather than selecting a day.
export function hitTestWeight(data,position,width,{height=202,y:vertical=null}={}) {
  if(!(width>74)||!Number.isFinite(position))return null;
  const g=weightChartGeometry(data,width,height);
  let nearest=null,distance=Infinity,verticalDistance=Infinity;
  g.weights.forEach((w,i)=>{
    const dx=Math.abs(g.x(g.times[i])-position),dy=vertical==null?0:Math.abs(g.y(g.values[i])-vertical);
    if(dx<distance||(dx===distance&&dy<verticalDistance)){nearest=w.id;distance=dx;verticalDistance=dy;}
  });
  return nearest;
}
export function stepWeight(data,id,key) {
  if(!['ArrowLeft','ArrowRight'].includes(key))return id;
  const {weights}=weightChartGeometry(data);
  if(!weights.length)return null;
  const found=weights.findIndex(w=>w.id===id),index=found<0?weights.length-1:found;
  return weights[Math.max(0,Math.min(weights.length-1,index+(key==='ArrowRight'?1:-1)))].id;
}
export function renderWeightReadout(data,id=null) {
  const {t,th}=chartText(data),{weights,unit}=weightChartGeometry(data),w=weights.find(w=>w.id===id)??weights.at(-1);
  if(!w)return t('chart.weight.none');
  const settings=entrySettings(w,data.settings),at=Date.parse(w.occurred_at);
  const weekday=dateFormat({weekday:'short',timeZone:w.date_only?'UTC':settings.timezone},settings.locale).format(new Date(w.date_only?w.entry_date:at));
  const stamp=w.date_only?`${weekday} ${dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},settings.locale).format(new Date(w.entry_date))}`:`${weekday} ${formatTime(at,settings)} ${shortZone(at,settings.timezone)}`;
  // 167a: that day's 7-day average, when the day meets its minimum.
  const zone=data.settings.timezone,average=sevenDayAverage(dayWeights(weights,zone),weightDate(w,zone)).kg;
  const averagePart=average==null?'':`<span><span class="weight-readout-sep"> · </span>${th('chart.weight.averageValue',{},{value:amountWithUnit(kgToUnit(average,unit).toFixed(1),unit)})}</span>`;
  // One line where it fits. Each separator leads its part and is clipped
  // by the readout's overflow when that part wraps to its own line.
  return `<span class="weight-readout-parts"><span>${e(amountWithUnit(number(kgToUnit(w.kg,unit),data.settings.locale),unit))}</span>${averagePart}<span><span class="weight-readout-sep"> · </span>${e(stamp)}</span></span>`;
}
// 167a: the chart's legend, in the Level graph's style; only series the chart draws.
export function renderWeightKey(data){
  const {th}=chartText(data);
  data=withEffectiveWeights(data);
  if(!data.weights?.length)return '';
  const line=dailyAverages(data.weights,data.settings.timezone).some(a=>a.kg!=null);
  const symbol=shape=>`<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true">${shape}</svg>`;
  return `<div class="legend weight-key">${line?`<span class="series-0">${symbol('<line x1="1" x2="27" y1="6" y2="6" stroke="var(--series-0)" stroke-width="2.5"/>')}${th('chart.weight.average')}</span>`:''}<span class="muted">${symbol('<circle cx="14" cy="6" r="3" fill="var(--series-0)" fill-opacity=".5"/>')}${th('chart.weight.weighIns')}</span></div>`;
}
// Bind once to the host, which survives SVG paints. Disposal also guards queued events.
export function bindWeightChart(host,{data,getSelection,onInspect,canInspect=()=>true}={}) {
  if(!host||!data.weights?.length)return ()=>{};
  let active=true,pointer=null;
  const current=()=>active&&canInspect();
  const inspect=event=>{
    const svg=host.querySelector('svg');if(!svg)return;
    const rect=svg.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))return;
    const box=svg.viewBox.baseVal,scale=Math.min(rect.width/box.width,rect.height/box.height);
    // SVG uses xMidYMid meet, including letterboxing on a stretched laptop graph.
    const x=(event.clientX-rect.left-(rect.width-box.width*scale)/2)/scale;
    const y=(event.clientY-rect.top-(rect.height-box.height*scale)/2)/scale;
    const id=hitTestWeight(data,x,box.width,{height:box.height,y});
    if(id!=null&&id!==getSelection())onInspect(id);
  };
  const stop=()=>{if(pointer!=null&&host.hasPointerCapture?.(pointer))host.releasePointerCapture(pointer);pointer=null;};
  const listeners={
    pointerdown:event=>{if(!current())return;stop();pointer=event.pointerId;host.setPointerCapture(pointer);inspect(event);},
    pointermove:event=>{if(current()&&(event.pointerType==='mouse'||pointer===event.pointerId))inspect(event);},
    pointerup:stop,pointercancel:stop,lostpointercapture:()=>{pointer=null;},
    keydown:event=>{if(current()&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();onInspect(stepWeight(data,getSelection(),event.key));}},
  };
  for(const [name,listener] of Object.entries(listeners))host.addEventListener(name,listener);
  return ()=>{active=false;stop();for(const [name,listener] of Object.entries(listeners))host.removeEventListener(name,listener);};
}
export function renderWeightChart(data,{now=Date.now(),width=350,height=202,crosshair=null}={}) {
  const {th}=chartText(data),{weights,unit,values,times,start,end,min,max,x,y}=weightChartGeometry(data,width,height);
  if(!weights.length)return `<p>${th('chart.weight.none')}</p>`;
  const index=weights.findIndex(w=>w.id===crosshair);
  const inspection=index<0?'':`<g data-weight-crosshair="${e(weights[index].id)}"><line x1="${x(times[index])}" x2="${x(times[index])}" y1="16" y2="${height-58}" stroke="var(--crosshair)"/><circle cx="${x(times[index])}" cy="${y(values[index])}" r="4.5" stroke="var(--paper)" stroke-width="2" fill="var(--series-0)"/></g>`;
  // 167a: the 7-day average is the line: one point per weigh-in day that meets its
  // minimum, at that day's local noon (as date-only entries; kept within the plotted
  // span), straight segments. 167b: a day below its minimum breaks the line; a lone
  // point is a round dot of the line's width. Weigh-ins are lighter dots, unconnected.
  const zone=data.settings.timezone,runs=[[]];
  for(const a of dailyAverages(weights,zone)){
    if(a.kg==null){if(runs.at(-1).length)runs.push([]);continue;}
    const t=Math.min(end,Math.max(start,wallInstant(a.day,'12:00',zone)));
    runs.at(-1).push(`${x(t).toFixed(2)},${y(kgToUnit(a.kg,unit)).toFixed(2)}`);
  }
  const average=runs.filter(r=>r.length).map(r=>`M${r.join(' L')}${r.length===1?' l0,0':''}`).join(' ');
  const first=formatDay(start,data.settings,now),last=formatDay(end,data.settings,now);
  let dates;
  const middle=start+(end-start)/2;
  // A rollback across midnight can put the midpoint on yesterday's date.
  if(first===last && (start===end || formatDay(middle,data.settings,now)===first)){
    dates=`<text class="axis" x="${x(middle)}" y="${height-10}" text-anchor="middle">${e(first)}</text>`;
  }else{
    dates=`<text class="axis" x="58" y="${height-10}">${e(first)}</text>`;
    // Both endpoints already face inward. Any other anchor extends beyond the plot.
    if(first!==last && endpointDatesFit(first,last,width-74))dates+=`<text class="axis" x="${width-16}" y="${height-10}" text-anchor="end">${e(last)}</text>`;
  }
  const locale=data.settings.locale;
  return `<svg class="weight-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${th(average?'chart.weight.labelAverage':'chart.weight.labelDots',{},{unit})}"><title>${th(average?'chart.weight.titleAverage':'chart.weight.titleDots')}</title>${[min,(min+max)/2,max].map(v=>`<line class="gridline" x1="58" x2="${width-16}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="52" y="${y(v)+4}" text-anchor="end">${v.toFixed(1)}</text>`).join('')}<text class="axis" x="5" y="10">${unit}</text>${weights.map((w,i)=>`<circle cx="${x(times[i])}" cy="${y(values[i])}" r="3" fill="var(--series-0)" fill-opacity=".5"><title>${e(weightDate(w,data.settings.timezone))}: ${amountWithUnit(number(values[i],locale),unit)}</title></circle>`).join('')}${average?`<path class="weight-average" d="${average}" fill="none" stroke="var(--series-0)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`:''}${inspection}<text class="axis weight-jab-label" x="4" y="${height-34}">${th('chart.weight.doses')}</text>${data.jabs.filter(j=>Date.parse(j.occurred_at)>=start&&Date.parse(j.occurred_at)<=end).map(j=>`<circle data-weight-jab="${e(j.id)}" cx="${x(Date.parse(j.occurred_at))}" cy="${height-38}" r="3" fill="var(--text)"><title>${e(logStamp(Date.parse(j.occurred_at),data.settings,now))} · ${e(medName(data,medicationOf(j)))}</title></circle>`).join('')}${dates}</svg>`;
}
