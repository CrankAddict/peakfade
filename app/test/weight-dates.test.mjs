import test from 'node:test';
import assert from 'node:assert/strict';
import { cases, frozenFingerprints, now } from './weight-dates-cases.mjs';
import { textWidth } from './weight-trend-fixtures.mjs';
import { renderWeightChart, renderAllLogs, renderVials, renderSupplyLinkDialog } from '../public/lib/logs-ui.js';
import { renderChart, renderReadout, formatChartTooltip } from '../public/lib/chart.js';
import { weightParts, levelParts } from '../mcp-ui/charts.js';
import { renderHome, renderJabs } from '../public/lib/render.js';
import { renderPlan, renderPlanDetails } from '../public/lib/planner-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { detail } from '../public/lib/coach-view.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { renderSignalPreview } from '../scripts/signals-fixtures.mjs';
import { oralFixture, dueFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';

const ticks=svg=>[...svg.matchAll(/<text class="axis" x="([^"]+)" y="192"(?: text-anchor="([^"]+)")?>([^<]+)<\/text>/g)]
  .map(([,x,anchor='start',text])=>({x:Number(x),anchor,text}));

test('268a: dates match their plotted locations and clear one space at both text scales',()=>{
  const collisions=new Set();
  for(const c of cases()){
    const {data,width}=c,svg=renderWeightChart(data,{now,width});
    const mcp=weightParts({weight:data,now},width,null);
    assert.equal(mcp.graph,svg);
    const list=ticks(svg);
    assert.deepEqual(list.map(t=>t.text),c.distinct&&c.fits?c.dates:[c.dates[0]]);
    assert.equal(new Set(list.map(t=>t.text)).size,list.length);
    let previous;
    for(const tick of list){
      const size=textWidth(tick.text,14);
      const left=tick.x-(tick.anchor==='middle'?size/2:tick.anchor==='end'?size:0);
      assert.ok(left>=58 && left+size<=width-16+1e-8);
      if(previous!==undefined)assert.ok(left-previous>=textWidth(' ',14)-1e-8);
      previous=left+size;
    }
    assert.equal(list[0].x,c.distinct?58:(width+42)/2);
    assert.equal(list[0].anchor,c.distinct?'start':'middle');
    if(list.length===2){assert.equal(list[1].x,width-16);assert.equal(list[1].anchor,'end');}
    if(c.distinct&&!c.fits)collisions.add(c.viewport+' at '+c.scale);
    if(c.name==='autumn fold'&&data.settings.timezone==='Europe/Copenhagen'){
      for(const [i,w] of data.weights.entries()){
        const at=new Date(w.occurred_at),clock=new Intl.DateTimeFormat('en-GB',{timeZone:data.settings.timezone,
          hour:data.settings.time_format==='12'?'numeric':'2-digit',minute:'2-digit',hourCycle:data.settings.time_format==='12'?'h12':'h23'}).format(at);
        const readout=weightParts({weight:data,now},width,w.id).readout;
        assert.ok(readout.includes(clock));assert.ok(readout.includes(i?'CET':'CEST'));
      }
    }
  }
  assert.deepEqual([...collisions].sort(),['360 at 1.3','390 at 1.3']);
});

test('268a: when a rollback crosses midnight, the date stays at a truthful endpoint',()=>{
  const c=[...cases()].find(c=>c.name==='autumn fold');
  const zone='America/St_Johns',stamps=['2009-11-01T02:30Z','2009-11-01T03:40Z'];
  const data={...c.data,settings:{...c.data.settings,timezone:zone},
    weights:c.data.weights.map((w,i)=>({...w,occurred_at:stamps[i],timezone:zone}))};
  const day=new Intl.DateTimeFormat('en-GB',{timeZone:zone,day:'numeric',month:'short',year:'numeric'});
  assert.equal(day.format((Date.parse(stamps[0])+Date.parse(stamps[1]))/2),'31 Oct 2009');
  assert.deepEqual(ticks(renderWeightChart(data,{now,width:350})),[{x:58,anchor:'start',text:'1 Nov 2009'}]);
});

test('268a: a positive gap smaller than one space is insufficient',()=>{
  const c=[...cases()].find(c=>c.name==='previous year');
  const combined=c.dates.reduce((n,v)=>n+textWidth(v,14),0);
  const minimum=Math.ceil(74+combined+textWidth(' ',14));
  assert.ok(minimum-1-74>combined);
  assert.equal(ticks(renderWeightChart(c.data,{now,width:minimum-1})).length,1);
  assert.equal(ticks(renderWeightChart(c.data,{now,width:minimum})).length,2);
});

test('268a: complete fitting weight SVGs and level SVGs match the frozen chart-dates-1 renderer',()=>{
  const oldWeight=(...args)=>renderWeightChart(...args).replace(/\u00a0(?=kg\b|lb\b)/g,' ');
  // 8b: the dose titles' 12-hour clock lost its leading zero. Restoring exactly that gives the frozen renderer's bytes.
  // dose-readout-1: while inspecting, a ring marks the dose the readout names. Removing exactly that ring does the same.
  let rings=0;
  const ring=/<circle data-dose-ring="s" cx="[\d.]+" cy="224" r="7\.5" fill="none" stroke="var\(--series-0\)" stroke-width="2"\/>/g;
  const oldLevel=(...args)=>renderChart(...args).replace(/, (\d:\d\d\s[ap]m)(?=<\/title>)/g,', 0$1').replace(ring,()=>{rings++;return '';});
  assert.deepEqual(frozenFingerprints(oldWeight,oldLevel),{
    fitting:88,weight:'a1766ccecb0da106bd96ebd16013221bacfa9c05ab465ab0d5423dd0147f0072',
    graphs:64,level:'521108c374023e2ed120563fd10368d0e3051d4d4209b058f563da17e077c394',
  });
  assert.equal(rings,64,'one ring per inspected graph, on its one logged dose');
});

const breakable=/\d[ \t\r\n]+mg\b/;
function displayText(html){
  return html.replace(/<title>[^<]*<\/title>/g,'').replace(/<[^>]+>/g,' ');
}
test('268a: displayed amounts are joined in app views, including names, source notes and tallies',()=>{
  const data=oralFixture(),options={now:FIXTURE_NOW};
  data.jabs[0].notes='Recorded 1.250 mg.';
  data.coach_notes=[{plan_id:data.plans[0].id,original_date:null,text:'Review 0.75 mg.',attribution:'Coach',occurred_at:FIXTURE_NOW}];
  data.change_history={events:[{entity_kind:'doses',entity_id:data.jabs[0].id,action:'edited',occurred_at:FIXTURE_NOW,attribution:'You'}]};
  const context={role:'watch',shared_name:'Alex'};
  const views={overview:renderHome(data,options),jabs:renderJabs(data,options),due:renderDueCard(dueFixture(),options),
    logs:renderAllLogs(data,options),supplies:renderVials(data,options),link:renderSupplyLinkDialog(data,data.vials[1],options),
    plan:renderPlan(data,options),revisions:renderPlanDetails(data),coach:detail({...data,view_context:context},'jab',data.jabs[0].id),
    history:historyPanel(data),sources:renderSources(data),signals:renderSignalPreview({kind:'day'})};
  for(const [name,html] of Object.entries(views)){
    const text=displayText(html);
    assert.match(text,/\d\u00a0mg\b/,name);
    assert.doesNotMatch(text,breakable,name);
  }
  assert.match(views.logs,/Recorded 1\.250\u00a0mg/);
  assert.match(views.revisions,/Review 0\.75\u00a0mg/);
  assert.equal(data.jabs[0].notes,'Recorded 1.250 mg.');
  assert.match(views.overview,/\d\u00a0<span>mg<\/span>/);
  assert.match(views.signals,/changed from 0\.5\u00a0mg to 1\u00a0mg/);
  assert.match(views.supplies,/\d\u00a0mg\/mL/);
  assert.equal(data.choices.find(m=>m.id==='rybelsus').name,'Rybelsus 1.5/4/9 mg');
  assert.match('1.25 mg',breakable);
});

test('268a: level graph readouts and native marker tooltips use the same display spacing',()=>{
  const settings={timezone:'UTC',time_format:'24'},s={id:'s',name:'Sample 1.25 mg',halfLife:96,tmax:24,F:1};
  const plot={settings,substances:[s],jabs:[{at:now,substance:'s',dose:1.25}],planned:[],now,start:now-1,end:now+3600000};
  const part=levelParts(plot,350,now);
  assert.equal(part.graph,renderChart({...plot,width:350,crosshair:now}));
  assert.equal(part.readout,renderReadout(now,plot.jabs,[s],settings));
  assert.match(part.readout,/7-day average<\/span> \d+\.\d{2}\u00a0mg/);
  assert.doesNotMatch(displayText(part.readout),breakable);
  const title={textContent:'Sample 1.25 mg: 0.80 mg'};
  formatChartTooltip({target:{matches:()=>true,querySelector:()=>title}});
  assert.equal(title.textContent,'Sample 1.25\u00a0mg: 0.80\u00a0mg');
});
