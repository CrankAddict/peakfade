import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, levelAt, sevenDayAverage, sampleSeries } from '../public/lib/engine.js';
import { renderChart, renderReadout, renderKey } from '../public/lib/chart.js';
import { renderDraftCurve } from '../public/lib/planner-ui.js';
import { plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { bootApp, A, meta, settle } from './load-harness.mjs';

// Simpson integration of the instant level, split at every dose in the window.
function integrated(doses, s, time) {
  const start=time-7*DAY, edges=[start,...new Set(doses.filter(j=>j.at>start&&j.at<time).map(j=>j.at).sort((a,b)=>a-b)),time];
  let sum=0;
  for(let i=1;i<edges.length;i++){
    const a=edges[i-1], b=edges[i], n=4096, h=(b-a)/n;
    for(let k=0;k<=n;k++){
      const weight=k===0||k===n?1:k%2?4:2;
      sum+=weight*levelAt(doses,s.id,a+k*h,s)*h/(3*7*DAY);
    }
  }
  return sum;
}
const substances=[{id:'a',name:'Sample A',halfLife:160,tmax:34,F:.8},{id:'b',name:'Sample B',halfLife:48,tmax:8,F:.5}];
const doses=[{substance:'a',at:0,dose:1},{substance:'b',at:2*DAY,dose:3},{substance:'a',at:7*DAY,dose:2},{substance:'a',at:14*DAY,dose:2,planned:true}];
test('Trailing exposure agrees with independent integration across the first week, step, carry-in and plan',t=>{
  let maximum=0;
  for(const s of substances)for(const time of [-DAY,0,DAY/8,3*DAY,7*DAY,10*DAY,14*DAY,16*DAY,30*DAY]){
    const value=sevenDayAverage(doses,s.id,time,s);
    const error=Math.abs(value-integrated(doses,s,time));maximum=Math.max(maximum,error);
    assert.ok(error<1e-8,s.id+' at '+time+' error '+error);
    if(time<=0)assert.equal(value,0);
  }
  t.diagnostic('Maximum absolute difference '+maximum+' mg (18 comparisons).');
  const s=substances[0], single=doses.slice(0,1);
  assert.ok(sevenDayAverage(single,'a',HOUR,s)<levelAt(single,'a',HOUR,s)/100);
  assert.ok(sevenDayAverage(doses,'a',16*DAY,s)>sevenDayAverage(doses.slice(0,-1),'a',16*DAY,s));
  assert.equal(sevenDayAverage(doses,'a',14*DAY,s),sevenDayAverage(doses.slice(0,-1),'a',14*DAY,s));
  assert.throws(()=>sevenDayAverage(doses,'a',NaN,s),RangeError);
});
test('Nearly equal rates and a very young dose retain positive exposure',()=>{
  const s={id:'a',halfLife:96,tmax:96/Math.LN2*(1-Number.EPSILON),F:.8};
  for(const time of [1,HOUR,6*DAY,13*DAY]){
    const exact=sevenDayAverage(doses.slice(0,1),'a',time,s),numeric=integrated(doses.slice(0,1),s,time);
    assert.ok(exact>0 && Math.abs(exact/numeric-1)<1e-9,String(time));
  }
});
test('Optional chart paths, scale, accessible key and per-medicine readout follow the same model',()=>{
  const plot={jabs:doses.slice(0,3),planned:doses.slice(3),substances,now:12*DAY,start:0,end:18*DAY};
  const settings={timezone:'UTC',time_format:'24'}, on={...settings,level_average:'on'};
  const graph=settings=>renderChart({...plot,settings}), read=settings=>renderReadout(16*DAY,plot.jabs,substances,settings,plot.planned);
  assert.match(renderKey(substances,settings),/type="button" data-level-average aria-label="7-day average" aria-pressed="false"/);
  assert.match(renderKey(substances,on),/aria-pressed="true"/);
  assert.doesNotMatch(graph(settings),/level-average|7-day average/);assert.equal(read(settings),read(on));assert.match(read(settings),/· 7-day avg\.<\/span><span class="visually-hidden">7-day average<\/span> [\d.]+\u00a0mg/);
  const svg=graph(on),values=read(on);assert.match(svg,/aria-label="[^"]*7-day average/);
  assert.match(svg,/class="level-average projection"[^>]*stroke-dasharray="5 3"/);
  for(const s of substances){
    for(const part of ['history','projection'])assert.ok(svg.includes('class="level-average '+part+'" data-substance="'+s.id+'"'));
    assert.ok(values.includes('7-day average</span> '+sevenDayAverage(doses,s.id,16*DAY,s).toFixed(2)+'\u00a0mg'));
  }
  const rows=sampleSeries(doses,substances,0,17*DAY,7,true);
  for(const row of rows)for(const s of substances)assert.equal(row.averages[s.id],sevenDayAverage(doses,s.id,row.time,s));
  const late=renderChart({...plot,substances:[substances[0]],jabs:doses.slice(0,1),planned:[],start:12*DAY,end:13*DAY,settings:on});
  const coordinates=[...late.matchAll(/<path class="level-average[^"]*"[^>]* d="([^"]+)"/g)].flatMap(m=>[...m[1].matchAll(/,([\d.-]+)/g)].map(x=>+x[1]));
  assert.ok(coordinates.length>2 && coordinates.every(y=>y>=30 && y<=224));
  const data=plannerFixture(true);data.settings.level_average='on';
  const draft=renderDraftCurve(data,data.plans[0],{now:FIXTURE_NOW});
  assert.match(draft,/data-level-average[^>]*aria-pressed="true"/);assert.match(draft,/data-draft-readout[^>]*>[\s\S]*7-day average<\/span> [\d.]+\u00a0mg/);
});
test('Key click in watch mode writes only the viewer setting, updates at once, and rolls back on failure',async()=>{
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{options:{following:[{...meta(),id:A.slice(6),can_plan:0}]}});
  await h.finish();h.run('void viewer.select('+JSON.stringify(A)+')');await settle();await h.finish();
  assert.match(h.root.innerHTML,/data-level-average[^>]*aria-pressed="false"/);
  const button={dataset:{},lastElementChild:{},hasAttribute:k=>k==='data-level-average',setAttribute(k,v){this[k]=v;},closest(s){return s==='button'?this:null;}};
  const graph={clientWidth:350},readout={},query=h.document.querySelector;
  const nodes={'[data-level-average]':button,'#chart':graph,'#readout':readout};
  h.document.querySelector=s=>nodes[s]??query(s);
  const click=()=>h.root.dispatch('click',{target:button});
  click();assert.equal(button['aria-pressed'],'true');assert.equal(h.run('data.settings.level_average'),'on');
  assert.match(graph.innerHTML,/class="level-average /);assert.match(readout.innerHTML,/7-day average<\/span> [\d.]+\u00a0mg/);
  const save=h.pending.find(r=>r.method==='PUT');
  assert.deepEqual([save.path,save.context,JSON.parse(save.body)],['settings','self',{level_average:'on'}]);
  await h.wave(r=>r===save,()=>({level_average:'on'}));
  click();assert.equal(button['aria-pressed'],'false');
  assert.doesNotMatch(graph.innerHTML,/level-average|7-day average/);assert.match(readout.innerHTML,/7-day average<\/span> [\d.]+\u00a0mg/);
  await h.wave(r=>r.method==='PUT',()=>({status:400,body:{error:'Display setting could not be saved.'}}));
  assert.equal(button['aria-pressed'],'true');assert.equal(h.message.textContent,'Display setting could not be saved.');
  assert.match(graph.innerHTML,/class="level-average /);assert.match(readout.innerHTML,/7-day average<\/span> [\d.]+\u00a0mg/);
  h.run("session.offline()");const count=h.issued.length;click();assert.equal(h.issued.length,count);
});
test('A bootstrap started before the preference write cannot roll it back on the due-card refresh',async()=>{
  const h=await bootApp(new URL('../public/app.js',import.meta.url));await h.finish();
  h.run('void refreshDue()');await settle();assert.ok(h.pending.some(r=>r.path==='bootstrap'));
  h.run('void toggleLevelAverage()');await h.wave(r=>r.method==='PUT',()=>({level_average:'on'}));
  await h.finish();assert.equal(h.run('data.settings.level_average'),'on');
});

// dose-graph-1 (Glemway/CagriSema step 5, PLAN CP6), with the switch on as in CP3 to CP5 (test/combination-fixture.mjs):
// a combination dose feeds two lines, and each has its own 7-day average from its own model. None is summed.
import { combinationAccount } from './combination-fixture.mjs';
import { graphData as linesOf } from '../public/lib/planner-ui.js';
import { engineJabs } from '../public/lib/render.js';
test('dose-graph-1: each line of a combination has its own 7-day average path and readout value; none is summed',async t=>{
  const T0=Date.parse('2026-11-02T08:00:00.000Z'),now=T0+17*DAY;
  const a=await combinationAccount(t,{now,doses:[0,7,14].map(week=>['glemway',new Date(T0+week*DAY).toISOString(),1.7]),plans:[]});
  const settings={...a.data.settings,level_average:'on'},g=linesOf(a.data,now,now+14*DAY),jabs=engineJabs(a.data);
  const svg=renderChart({...g,now,start:T0-DAY,end:now+14*DAY,width:700,settings});
  for(const id of ['semaglutide','cagrilintide'])assert.equal((svg.match(new RegExp(`<path class="level-average (?:history|projection)" data-substance="${id}"`,'g'))??[]).length,2,id);
  const readout=renderReadout(now,g.jabs,g.substances,settings,g.planned);
  const shown=[...readout.matchAll(/<span class="visually-hidden">7-day average<\/span> ([\d.]+) mg/g)].map(m=>m[1]);
  const own=g.substances.map(s=>sevenDayAverage(jabs,s.id,now,s));
  assert.deepEqual(shown,own.map(v=>v.toFixed(2)));
  // The semaglutide average is the larger, by the ratio of the bioavailabilities; their sum appears nowhere.
  assert.ok(Math.abs(own[1]/own[0]-.82/.89)<1e-9);
  assert.doesNotMatch(readout+svg,new RegExp(`(?<![\\d.])${(own[0]+own[1]).toFixed(2).replace('.','\\.')}(?!\\d)`));
});
