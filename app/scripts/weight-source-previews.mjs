import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chartData } from '../server/mcp-chart.js';
import { chartMarkup } from '../mcp-ui/charts.js';
import { shell } from '../public/lib/render.js';
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight, renderAllLogs } from '../public/lib/logs-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { INTERVALS_GARMIN_NOTE } from '../server/intervals/core.js';
import { wellnessFixture } from './wellness-fixtures.mjs';
import { fixture } from './fixtures.mjs';
import { formatReviewPreview } from './preview-format.mjs';

export const day='2026-11-25',now=Date.parse(day+'T12:00:00Z');
export function sourceFixture(){
  const data=wellnessFixture('empty'),zone=data.settings.timezone;
  const labels={garmin:'Garmin',intervals:'Intervals.icu',manual:'Manual'};
  const metric=(date,source,metric,value,unit)=>({
    id:[source,metric,date].join('-'),metric,local_date:date,timezone:zone,value,unit,
    source_id:source,source_kind:source==='manual'?'manual':'provider',source_label:labels[source],
    hrv_type:metric==='hrv'?'RMSSD':null
  });
  const weights=[{id:'first',occurred_at:'2026-11-21T06:45:00Z',timezone:zone,kg:81.8,source:'manual',notes:''}];
  return withEffectiveWeights({...data,weights,raw_weights:weights,api_enabled:true,garmin_enabled:true,intervals_enabled:true,intervals_note:INTERVALS_GARMIN_NOTE,
    metric_sources:Object.entries(labels).map(([id,label])=>({id,label,kind:id==='manual'?'manual':'provider'})),
    check_ins:[{id:'check-in',local_date:day,occurred_at:day+'T07:30:00Z',timezone:zone,feeling:'OK',time_not_set:0}],
    wellness_values:[],daily_metric_values:[
      metric('2026-11-22','garmin','weight',81.6,'kg'),metric('2026-11-23','intervals','weight',81.4,'kg'),
      metric('2026-11-24','intervals','weight',81.2,'kg'),metric(day,'garmin','weight',81.1,'kg'),
      metric(day,'intervals','sleep_hours',7.5,'h'),metric(day,'manual','hrv',54,'ms')
    ]});
}
// End the tool request on the selected Intervals.icu day to show its native latest readout.
export function chartExample(data=sourceFixture()){
  const logged={...fixture().jabs[0],occurred_at:'2026-11-21T08:00:00Z'};
  const model={...data,jabs:[logged],raw:{...data,weight_history:data.raw_weights}};
  return chartData(model,new URLSearchParams({from:'2026-11-21',to:'2026-11-24'}),now,true);
}
const chartWidth=560;
function chartComparison(data){
  const {plot,text}=chartExample(data);
  const before=readFileSync(new URL('./weight-source-mcp-before.html',import.meta.url),'utf8').trimEnd();
  const after=chartMarkup(plot,text,chartWidth);
  function panel(label,markup){
    // Both live documents own the same IDs. Prefix their local references when placing them on one page.
    const prefix='mcp-'+label.toLowerCase()+'-';
    const content=markup.replace(/\b(id|aria-describedby|aria-labelledby)="([^"]+)"/g,(_,attr,ids)=>
      attr+'="'+ids.split(' ').map(id=>prefix+id).join(' ')+'"')
      .replace('<h1>','<h4 class="mcp-title">').replace('</h1>','</h4>')
      .replace(/<h2\b/g,'<h5').replaceAll('</h2>','</h5>');
    return `<div class="mcp-example"><h3>${label}</h3><div class="mcp-document">${content}</div></div>`;
  }
  return '<section class="panel mcp-comparison" aria-labelledby="mcp-comparison-title"><h2 id="mcp-comparison-title">MCP chart comparison</h2><div class="mcp-pair">'+panel('Before',before)+panel('After',after)+'</div></section>';
}
function chartComparisonCss(){
  const css=readFileSync(new URL('../mcp-ui/chart.css',import.meta.url),'utf8')
    .replace(/^html\{/m,':scope{').replace(/^body\{/m,':scope{').replace(/\bh1\b/g,'.mcp-title').replace(/\bh2\b/g,'h5');
  return '.mcp-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:24px}.mcp-example{min-width:0}.mcp-document{border:1px solid var(--border)}@scope (.mcp-document){'+css+'}';
}
export function buildWeightSourcePreviews(css,captureCss){
  const dir=new URL('../../previews/weight-sources/',import.meta.url);
  const data=sourceFixture(),opts={now,periodNow:now,staticOpen:true};
  const overlay=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
  const wellness=shell(renderWellness(data,opts),'wellness');
  // 410a: Wellness (03) and Plan (04) open the same day view.
  const planDialog=renderDayView(data,day,opts);
  const weight=renderWeight(data,{...opts,chartWidth:660,chartHeight:360,crosshair:'intervals-weight-2026-11-24'});
  const compared=weight.replace('<section class="panel weight-entries">',match=>chartComparison(data)+match);
  const pages=[
    ['01-wellness-phone',390,'light',wellness],
    ['02-weight-readout-desktop-dark',1440,'dark',shell(compared,'weight')],
    ['03-day-view-phone',390,'light',overlay(wellness,renderDayView(data,day,opts))],
    ['04-plan-day-phone',390,'light',overlay(shell(renderPlan(data,opts),'plan'),planDialog)],
    ['05-all-entries-desktop',1440,'light',shell(renderAllLogs(data,opts),'all-entries')]
  ];
  writeReviewPages(dir,pages,css,captureCss);
}
export function writeReviewPages(dir,pages,css,captureCss){
  mkdirSync(dir,{recursive:true});
  const styles=css.replace(/(?<![\w-])form(?=[\s.:{[>,])/g,'[data-preview-form]');
  for(const [name,width,theme,content] of pages){
    const scene=content.replace(/<form\b/g,'<div data-preview-form').replace(/<\/form>/g,'</div>')
      .replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${content.match(/<h1[^>]*>([^<]+)/)[1]} · Peakfade</title><style>${styles}${captureCss}${name==='02-weight-readout-desktop-dark'?chartComparisonCss():''}</style></head><body><div class="preview-frame" style="--preview-width:${width}px">${scene}</div></body></html>`;
    writeFileSync(new URL(name+'.html',dir),formatReviewPreview(html,{requiredTokens:true}));
  }
}
