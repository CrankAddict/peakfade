import test from 'node:test';
import assert from 'node:assert/strict';
import { combinationAccount } from './combination-fixture.mjs';
import { DAY, HOUR, levelAt, summary, doseLevel } from '../public/lib/engine.js';
import { graphData } from '../public/lib/planner-ui.js';
import { engineJabs, renderHome } from '../public/lib/render.js';
import { renderChart, renderReadout } from '../public/lib/chart.js';

// dose-graph-1 (Glemway/CagriSema step 5, PLAN CP6), with the switch on as in CP3 to CP5 (test/combination-fixture.mjs).
// One injection feeds two lines, semaglutide and cagrilintide, each with the full recorded dose and its own model.
// Only the graph splits: one marker per injection, and no summed number anywhere.
const iso=ms=>new Date(ms).toISOString(),T0=Date.parse('2026-11-02T08:00:00.000Z');
const weekly=(medication,from,count,dose)=>Array.from({length:count},(_,i)=>[medication,iso(T0+(from+i)*7*DAY),dose]);
const account=(t,doses,now)=>combinationAccount(t,{now,doses,plans:[]});
const lines=(data,now)=>graphData(data,now,now+21*DAY).substances;
const line=(data,now,id)=>lines(data,now).find(s=>s.id===id);
const markers=html=>[...html.matchAll(/<circle data-jab-marker="([^"]+)"[^>]*><title>([^<]*)<\/title>/g)].map(m=>[m[1],m[2]]);
const chartOf=(data,now,start,end)=>{const g=graphData(data,now,end);return renderChart({...g,now,start,end,width:700,settings:data.settings});};

test('dose-graph-1: one 1.7 mg dose gives 1.24 mg semaglutide and 1.14 mg cagrilintide at 48 h, each at its own 100%',async t=>{
  for(const entry of ['glemway','cagrisema']){
    const now=T0+48*HOUR,a=await account(t,[[entry,iso(T0),1.7]],now),jabs=engineJabs(a.data);
    // Two lines, named by the drug-name product whichever entry was logged; semaglutide first.
    assert.deepEqual(lines(a.data,now).map(s=>[s.id,s.name]),[['semaglutide','Semaglutide (CagriSema)'],['cagrilintide','Cagrilintide (CagriSema)']],entry);
    for(const [id,shown,F] of [['semaglutide','1.24',.89],['cagrilintide','1.14',.82]]){
      const s=line(a.data,now,id),level=levelAt(jabs,id,now,s),stat=summary(jabs,id,now,s);
      // Checked against the label model, not copied from the plan: at tmax (48 h) A = D·F·2^(-tmax/t½), t½ 168 h.
      assert.deepEqual([s.halfLife,s.tmax,s.F],[168,48,F],id);
      assert.ok(Math.abs(level-1.7*F*2**(-48/168))<1e-12,id);assert.equal(level.toFixed(2),shown,id);
      assert.ok(Math.abs(stat.percent-100)<1e-9,id);assert.equal(stat.peak.at,now,id);
    }
    // The two lines differ by the ratio of the bioavailabilities, about 92%.
    assert.ok(Math.abs(levelAt(jabs,'cagrilintide',now,line(a.data,now,'cagrilintide'))/levelAt(jabs,'semaglutide',now,line(a.data,now,'semaglutide'))-.82/.89)<1e-12);
  }
});

test('dose-graph-1: Wegovy to Glemway, semaglutide continues and cagrilintide starts; the semaglutide line keeps its place',async t=>{
  const now=T0+28*DAY,switched=await account(t,[...weekly('wegovy',0,2,2.4),...weekly('glemway',2,2,1.7)],now),before=await account(t,weekly('wegovy',0,2,2.4),now);
  const jabs=engineJabs(switched.data),wegovyOnly=engineJabs(before.data),sema=line(switched.data,now,'semaglutide'),cagri=line(switched.data,now,'cagrilintide');
  const first=T0+14*DAY;
  // Before the first Glemway dose cagrilintide is nothing, and semaglutide is exactly the Wegovy line.
  for(const at of [T0+DAY,T0+10*DAY,first]){assert.equal(levelAt(jabs,'cagrilintide',at,cagri),0);assert.equal(levelAt(jabs,'semaglutide',at,sema),levelAt(wegovyOnly,'semaglutide',at,sema));}
  // After it, semaglutide is the Wegovy residual plus the Glemway dose's semaglutide; cagrilintide is the Glemway dose's alone.
  const at=first+6*DAY,added=doseLevel(1.7,6*24,sema);
  assert.ok(Math.abs(levelAt(jabs,'semaglutide',at,sema)-(levelAt(wegovyOnly,'semaglutide',at,sema)+added))<1e-12);
  assert.ok(Math.abs(levelAt(jabs,'cagrilintide',at,cagri)-doseLevel(1.7,6*24,cagri))<1e-12);
  // The semaglutide line keeps the first colour before and after the switch.
  assert.deepEqual(lines(before.data,now).map(s=>s.id),['semaglutide']);assert.deepEqual(lines(switched.data,now).map(s=>s.id),['semaglutide','cagrilintide']);
  assert.equal(line(before.data,now,'semaglutide').name,'Semaglutide');assert.equal(sema.name,'Semaglutide (CagriSema)');
  // Every injection has one marker: Wegovy's named by its substance, Glemway's by its product with its pair.
  const svg=chartOf(switched.data,now,T0-DAY,now+7*DAY);
  assert.deepEqual(markers(svg).map(([,title])=>title.split(',')[0]).sort(),['Glemway: 1.7 mg/1.7 mg','Glemway: 1.7 mg/1.7 mg','Semaglutide: 2.4 mg','Semaglutide: 2.4 mg']);
  assert.ok(markers(svg).every(([id])=>id==='semaglutide'),'in the semaglutide line\'s colour');
});

test('dose-graph-1: Glemway to Wegovy, cagrilintide decays alone with its own 10% note',async t=>{
  const now=T0+28*DAY,a=await account(t,[...weekly('glemway',0,2,1.7),...weekly('wegovy',2,2,2.4)],now);
  const jabs=engineJabs(a.data),sema=line(a.data,now,'semaglutide'),cagri=line(a.data,now,'cagrilintide');
  assert.deepEqual(jabs.filter(j=>j.substance==='cagrilintide').map(j=>j.brand_id),['glemway','glemway'],'Wegovy adds no cagrilintide');
  // From the last Glemway dose's peak on, cagrilintide only falls, through now and the weeks after.
  const peak=T0+7*DAY+48*HOUR;let previous=levelAt(jabs,'cagrilintide',peak,cagri);
  for(let at=peak+12*HOUR;at<=now+21*DAY;at+=12*HOUR){const level=levelAt(jabs,'cagrilintide',at,cagri);assert.ok(level<previous,iso(at));previous=level;}
  // Semaglutide carries on with Wegovy: each line has its own peak, percent and 10% time.
  const s=summary(jabs,'semaglutide',now,sema),c=summary(jabs,'cagrilintide',now,cagri);
  assert.equal(s.peak.lastAt,T0+21*DAY);assert.equal(c.peak.lastAt,T0+7*DAY);assert.ok(c.daysBelow10<s.daysBelow10);
  const home=renderHome(a.data,{now});
  const notes=[...home.matchAll(/<article class="level-card"><h3>([^<]+)<\/h3>[\s\S]*?<p class="threshold-note">([^<]+)<\/p>/g)].map(m=>[m[1],m[2]]);
  assert.deepEqual(notes.map(([name])=>name),['Semaglutide (CagriSema)','Cagrilintide (CagriSema)']);
  assert.notEqual(notes[0][1],notes[1][1],'each line its own 10% note');
});

test('dose-graph-1: an unrelated dose at the same instant keeps its own marker; planned injections are marked once too',async t=>{
  const now=T0+3*DAY,at=iso(T0),plan={medication_id:'glemway',rule:'interval',interval_days:7,local_time:'09:00',timezone:'Europe/Copenhagen',start_date:'2026-11-09',end_date:null,max_count:2,dose:1.7,fold:'earlier',weekdays:[],dates:[],steps:[]};
  const a=await combinationAccount(t,{now,doses:[['glemway',at,1.7],['wegovy',at,0.25],['mounjaro',at,2.5]],plans:[plan]});
  const svg=chartOf(a.data,now,T0-DAY,now+21*DAY),drawn=markers(svg);
  assert.equal(drawn.length,3,'three injections, three markers');
  assert.deepEqual(drawn.map(([,title])=>title.split(',')[0]).sort(),['Glemway: 1.7 mg/1.7 mg','Semaglutide: 0.25 mg','Tirzepatide: 2.5 mg']);
  assert.equal((svg.match(/data-planned-marker=/g)??[]).length,2,'two planned injections, two markers');
  assert.match(svg,/<title>Planned: Glemway, 1\.7 mg\/1\.7 mg, /);
});

test('dose-graph-1: a cagrilintide model override changes only the cagrilintide line',async t=>{
  const now=T0+10*DAY,a=await account(t,weekly('glemway',0,2,1.7),now),times=[T0+DAY,T0+5*DAY,now,now+7*DAY];
  const levels=data=>{const jabs=engineJabs(data);return ['semaglutide','cagrilintide'].map(id=>times.map(at=>levelAt(jabs,id,at,line(data,now,id))));};
  const [semaBefore,cagriBefore]=levels(a.data);
  const saved=await a.call('medications/cagrilintide','PUT',{halfLife:100,tmax:30,F:0.7});assert.equal(saved.status,200,JSON.stringify(saved.data));
  const data=(await a.call('bootstrap')).data,[semaAfter,cagriAfter]=levels(data);
  assert.deepEqual([line(data,now,'cagrilintide').halfLife,line(data,now,'cagrilintide').tmax,line(data,now,'cagrilintide').F],[100,30,0.7]);
  assert.deepEqual(semaAfter,semaBefore,'semaglutide unchanged');
  assert.ok(cagriAfter.every((level,i)=>level!==cagriBefore[i]),'cagrilintide follows its own model');
});

test('dose-graph-1: no combined number anywhere: not in the cards, readout, key, chart or its titles',async t=>{
  const now=T0+48*HOUR,a=await account(t,[['glemway',iso(T0),1.7]],now),html=renderHome(a.data,{now,crosshair:now});
  // The two levels each appear; their sum (2.38) and a summed dose (3.4) never do.
  assert.match(html,/<b>1\.24 mg<\/b>/);assert.match(html,/<b>1\.14 mg<\/b>/);
  assert.doesNotMatch(html,/(?<![\d.])(?:2[.,]3[89]|3[.,]4)(?!\d)/);
  assert.match(html,/Dose: 1\.7 mg\/1\.7 mg · /);
  const readout=renderReadout(now,engineJabs(a.data),lines(a.data,now),a.data.settings,[]);
  assert.equal((readout.match(/readout-dose">Dose: 1\.7 mg\/1\.7 mg/g)??[]).length,2,'each line names the injection behind it, as its pen states it');
  // Both lines name the same injection: one marker and one ring for it.
  const svg=renderChart({...graphData(a.data,now,now+21*DAY),now,start:T0-DAY,end:now+21*DAY,width:700,settings:a.data.settings,crosshair:now});
  assert.equal(markers(svg).length,1);assert.equal((svg.match(/data-dose-ring=/g)??[]).length,1);
  assert.equal((svg.match(/<path class="history" data-substance=/g)??[]).length,2,'two lines');
});
