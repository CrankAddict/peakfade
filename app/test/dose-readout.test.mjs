import test from 'node:test';
import assert from 'node:assert/strict';
import { renderChart, renderReadout, chartBounds, COLORS, LEVEL_TEXT } from '../public/lib/chart.js';
import { DAY } from '../public/lib/engine.js';
import { formatDay } from '../public/lib/time.js';
import { renderHome } from '../public/lib/render.js';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import { graphData } from '../public/lib/planner-ui.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';

// dose-readout-1 (Daniel D1, D3 and D4, 17 Dec 2026). The readout names, under each medicine's level, the
// latest dose at or before the inspected time ("Dose: 1.2 mg · Fri 27 Nov", or "Planned dose: …"); a ring marks
// that dose's marker while inspecting. No dose labels on the graph, no snapping; markers and titles as before.
// Made-up data: weekly tirzepatide on Fridays at 17:30 (Europe/Copenhagen, CET), 1.5 mg, 1.5 mg six days later,
// then 0.6, 1, 1.2, 1.2 and 1.2 mg, and weekly 1.2 mg planned. Seen on Thu 17 Dec 2026 at 12:00.
const NBSP=' ',settings={timezone:'Europe/Copenhagen',time_format:'24'};
const at=day=>Date.parse(`${day}T16:30:00Z`);
const NOW=Date.parse('2026-12-17T11:00:00Z');
const TIRZ={id:'tirzepatide',name:'Tirzepatide',halfLife:132,tmax:24,F:.8};
const LOGGED=[['2026-10-30',1.5],['2026-11-05',1.5],['2026-11-13',.6],['2026-11-20',1],['2026-11-27',1.2],['2026-12-04',1.2],['2026-12-11',1.2]].map(([day,dose])=>({substance:'tirzepatide',dose,at:at(day)}));
const PLANNED=['2026-12-18','2026-12-25','2027-01-01'].map(day=>({substance:'tirzepatide',dose:1.2,at:at(day),planned:true}));
const plot={jabs:LOGGED,planned:PLANNED,substances:[TIRZ],now:NOW,start:NOW-63*DAY,end:NOW+27*DAY,width:350,settings};
const read=(time,p=plot,say)=>renderReadout(time,p.jabs,p.substances,p.settings,p.planned,...(say?[say]:[]));
const doseLines=html=>[...html.matchAll(/<small class="readout-note readout-dose[^"]*"[^>]*>([^<]*)<\/small>/g)].map(m=>m[1]);
const tags=html=>html.match(/<\/?[a-z]+/g);
const RING=/<circle data-dose-ring="([^"]*)" cx="([^"]*)" cy="([^"]*)" r="7\.5" fill="none" stroke="([^"]*)" stroke-width="2"\/>/g;
const rings=svg=>[...svg.matchAll(RING)].map(m=>({id:m[1],cx:Number(m[2]),cy:Number(m[3]),stroke:m[4]}));
const markers=svg=>[...svg.matchAll(/<(?:circle data-jab-marker|rect data-planned-marker)="[^"]*"[^>]*>(?:(?!<\/circle>|<\/rect>)[\s\S])*<\/(?:circle|rect)>/g)].map(m=>m[0]);
const xAt=(p,time)=>{const b=chartBounds(p.width);return b.left+(time-p.start)/(p.end-p.start)*(b.right-b.left);};
const near=(a,b)=>Math.abs(a-b)<1e-9;

test('dose-readout-1: the readout names the logged or planned dose at or before the inspected time, and is blank before the first dose',()=>{
  const cases=[
    [NOW,`Dose: 1.2${NBSP}mg · Fri 11 Dec`,'at first load the readout is at now and names the latest dose'],
    [NOW+3600000,`Dose: 1.2${NBSP}mg · Fri 11 Dec`,'after now, before the next planned dose, the logged one is still behind the curve'],
    [Date.parse('2026-11-14T11:00:00Z'),`Dose: 0.6${NBSP}mg · Fri 13 Nov`,'a past point names the dose before it, not the newest dose'],
    [at('2026-11-05'),`Dose: 1.5${NBSP}mg · Thu 5 Nov`,'at the dose instant itself'],
    [at('2026-11-05')-1,`Dose: 1.5${NBSP}mg · Fri 30 Oct`,'a millisecond before it, the dose before'],
    [Date.parse('2026-12-20T11:00:00Z'),`Planned dose: 1.2${NBSP}mg · Fri 18 Dec`,'in the planned part'],
    [Date.parse('2027-01-01T11:00:00Z'),`Planned dose: 1.2${NBSP}mg · Fri 25 Dec 2026`,'a dose in another year than the inspected time names its year'],
    [Date.parse('2027-01-02T11:00:00Z'),`Planned dose: 1.2${NBSP}mg · Fri 1 Jan`,'weekday and date, no clock'],
  ];
  for(const [time,text,why] of cases){
    const html=read(time);
    assert.deepEqual(doseLines(html),[text],why);
    assert.ok(html.includes(`<small class="readout-note readout-dose">${text}</small>`),why);
  }
  // Directly under the level and its 7-day average, before the reserved planned-estimate line.
  assert.match(read(NOW),new RegExp(`<strong class="series-0"><span>Tirzepatide</span><b>[\\d.]+${NBSP}mg</b><small class="readout-average">(?:(?!</small>).)*</small><small class="readout-note readout-dose">Dose: 1\\.2${NBSP}mg · Fri 11 Dec</small><small class="readout-note readout-spacer" aria-hidden="true"></small></strong>`));
  assert.match(read(Date.parse('2026-12-20T11:00:00Z')),/<small class="readout-note readout-dose">Planned dose: [^<]*<\/small><small class="readout-note">Planned estimate<\/small><\/strong>/);
  // Before the medicine's first dose the line is reserved, blank and hidden from screen readers.
  for(const time of [at('2026-10-30')-1,plot.start]){
    assert.deepEqual(doseLines(read(time)),['']);
    assert.ok(read(time).includes('<small class="readout-note readout-dose readout-spacer" aria-hidden="true"></small>'));
  }
  // The words are the catalog's (LEVEL_TEXT is held equal to it by test/i18n.test.mjs).
  assert.equal(EN['overview.graph.dose'],'Dose: {dose} · {day}');assert.equal(EN['overview.graph.plannedDose'],'Planned dose: {dose} · {day}');
  assert.equal(LEVEL_TEXT['overview.graph.dose'],EN['overview.graph.dose']);assert.equal(LEVEL_TEXT['overview.graph.plannedDose'],EN['overview.graph.plannedDose']);
});

test('dose-readout-1: the readout keeps the same tags before the first dose, before now and after crossing into the plan',()=>{
  const times=[at('2026-10-30')-1,NOW-DAY,NOW,NOW+3600000,Date.parse('2026-12-20T11:00:00Z'),plot.end];
  const shapes=times.map(time=>tags(read(time)));
  for(const [i,shape] of shapes.entries())assert.deepEqual(shape,shapes[0],String(times[i]));
  // Every row keeps two reserved lines: the dose and the planned estimate.
  for(const time of times)assert.equal((read(time).match(/<small class="readout-note/g)??[]).length,2,String(time));
});

test('dose-readout-1: one dose line per medicine, with two medicines on one plot and with mg and IU on two plots',()=>{
  const SEMA={id:'semaglutide',name:'Semaglutide',halfLife:168,tmax:48,F:.89};
  const sema=[['2026-11-30',.5],['2026-12-07',.5],['2026-12-14',1]].map(([day,dose])=>({substance:'semaglutide',dose,at:Date.parse(`${day}T08:00:00Z`)}));
  const two={...plot,jabs:[...LOGGED,...sema],substances:[TIRZ,SEMA]};
  assert.deepEqual(doseLines(read(NOW,two)),[`Dose: 1.2${NBSP}mg · Fri 11 Dec`,`Dose: 1${NBSP}mg · Mon 14 Dec`]);
  assert.deepEqual(doseLines(read(Date.parse('2026-12-01T12:00:00Z'),two)),[`Dose: 1.2${NBSP}mg · Fri 27 Nov`,`Dose: 0.5${NBSP}mg · Mon 30 Nov`]);
  assert.deepEqual(doseLines(read(Date.parse('2026-11-29T12:00:00Z'),two)),[`Dose: 1.2${NBSP}mg · Fri 27 Nov`,''],'semaglutide has not started yet');
  const rows=read(NOW,two).match(/<strong class="series-\d">[\s\S]*?<\/strong>/g);
  assert.deepEqual(rows.map(row=>doseLines(row).length),[1,1]);
  // On one plot, each medicine's ring is on its own dose, in its own colour.
  const svg=renderChart({...two,crosshair:NOW});
  assert.deepEqual(rings(svg).map(r=>[r.id,r.stroke]),[['tirzepatide',COLORS[0]],['semaglutide',COLORS[1]]]);
  assert.ok(near(rings(svg)[0].cx,xAt(two,at('2026-12-11'))));assert.ok(near(rings(svg)[1].cx,xAt(two,Date.parse('2026-12-14T08:00:00Z'))));
  // mg and IU: two plots, a line for each medicine, the IU amount grouped as the Logbook writes it.
  const HCG={id:'hcg',name:'hCG',halfLife:33,tmax:6,F:1,dose_unit:'IU'};
  const hcg=['2026-12-10','2026-12-14','2026-12-17'].map(day=>({substance:'hcg',dose:5000,at:Date.parse(`${day}T08:00:00Z`)}));
  const mixed={...plot,jabs:[...LOGGED,...hcg],planned:[...PLANNED,{substance:'hcg',dose:5000,at:Date.parse('2026-12-21T08:00:00Z'),planned:true}],substances:[TIRZ,HCG]};
  assert.deepEqual(doseLines(read(NOW,mixed)),[`Dose: 1.2${NBSP}mg · Fri 11 Dec`,`Dose: 5,000${NBSP}IU · Thu 17 Dec`]);
  assert.deepEqual(doseLines(read(Date.parse('2026-12-22T12:00:00Z'),mixed)),[`Planned dose: 1.2${NBSP}mg · Fri 18 Dec`,`Planned dose: 5,000${NBSP}IU · Mon 21 Dec`]);
  const [mg,iu,...rest]=renderChart({...mixed,crosshair:Date.parse('2026-12-22T12:00:00Z')}).split(/(?<=<\/svg>)/);
  assert.equal(rest.length,0);assert.match(mg,/<text x="0" y="16" class="axis">mg<\/text>/);assert.match(iu,/<text x="0" y="16" class="axis">IU<\/text>/);
  assert.deepEqual(rings(mg).map(r=>[r.id,r.stroke]),[['tirzepatide',COLORS[0]]]);assert.deepEqual(rings(iu).map(r=>[r.id,r.stroke]),[['hcg',COLORS[1]]]);
  assert.ok(near(rings(mg)[0].cx,xAt(mixed,at('2026-12-18'))));assert.ok(near(rings(iu)[0].cx,xAt(mixed,Date.parse('2026-12-21T08:00:00Z'))));
});

test('dose-readout-1: the amount is written as the Logbook writes it, in the viewer\'s locale ("1,2 mg")',()=>{
  const danish={...settings,locale:'da-DK'},time=Date.parse('2026-11-28T12:00:00Z');
  const line=(dose,locale=danish)=>doseLines(read(time,{...plot,settings:locale,jabs:LOGGED.map(j=>j.at===at('2026-11-27')?{...j,dose}:j)}))[0];
  assert.equal(line(1.2),`Dose: 1,2${NBSP}mg · ${formatDay(at('2026-11-27'),danish,time,true)}`);
  assert.match(line(1.2),/^Dose: 1,2 mg · \S.*\b27\b.*\bnov/);
  assert.match(line(1.25),/^Dose: 1,25 mg · /);assert.match(line(2/3),/^Dose: 0,667 mg · /,'up to three decimals');
  assert.match(line(2/3,settings),/^Dose: 0\.667 mg · Fri 27 Nov$/);assert.match(line(5,settings),/^Dose: 5 mg · /);
  // The same amount as the Logbook (All entries) writes for the same dose, in the same locale.
  const data=withLogs(plannerFixture());data.settings.locale='da-DK';data.jabs[0].dose=1.25;
  assert.match(renderAllLogs(data,{now:FIXTURE_NOW}),new RegExp(`<strong>Ozempic</strong> · <span class="entry-unit">1,25${NBSP}mg</span>`));
  const g=graphData(data,FIXTURE_NOW,FIXTURE_NOW+9*DAY),newest=Date.parse(data.jabs[0].occurred_at);
  assert.deepEqual(doseLines(renderReadout(FIXTURE_NOW,g.jabs,g.substances,data.settings,g.planned)),[`Dose: 1,25${NBSP}mg · ${formatDay(newest,data.settings,FIXTURE_NOW,true)}`]);
});

test('dose-readout-1: the dose line and the ring are escaped',()=>{
  const odd={...TIRZ,id:'a"b<c',name:'Tirz <b>&'},p={...plot,substances:[odd],jabs:LOGGED.map(j=>({...j,substance:odd.id})),planned:PLANNED.map(j=>({...j,substance:odd.id}))};
  const say=(key,values={})=>'day' in values?`<i>${key}</i> "${values.dose}" & '${values.day}'`:LEVEL_TEXT[key].replace(/\{(\w+)\}/g,(all,name)=>values[name]??all);
  const html=read(NOW,p,say);
  assert.deepEqual(doseLines(html),[`&lt;i&gt;overview.graph.dose&lt;/i&gt; &quot;1.2${NBSP}mg&quot; &amp; &#39;Fri 11 Dec&#39;`]);
  assert.doesNotMatch(html,/<i>|<b>&/);assert.match(html,/<span>Tirz &lt;b&gt;&amp;<\/span>/);
  assert.deepEqual(rings(renderChart({...p,crosshair:NOW,say})).map(r=>r.id),['a&quot;b&lt;c']);
});

test('dose-readout-1: the ring shows only while inspecting, on the dose the readout names, under the markers',()=>{
  assert.deepEqual(rings(renderChart({...plot})),[],'nothing new without a crosshair, as at first load');
  for(const width of [280,350,1136])assert.deepEqual(rings(renderChart({...plot,width})),[]);
  const svg=renderChart({...plot,crosshair:NOW}),[ring]=rings(svg),b=chartBounds(plot.width);
  assert.equal(rings(svg).length,1);assert.deepEqual([ring.id,ring.cy,ring.stroke],['tirzepatide',b.bottom,COLORS[0]]);
  // It circles the 11 Dec marker itself, and the markers stay the final layer above it.
  const marker=svg.match(/<circle data-jab-marker="tirzepatide" cx="([^"]*)" cy="([^"]*)" r="4" fill="[^"]*"><title>Tirzepatide: 1\.2 mg, 11 Dec 2026, 17:30<\/title><\/circle>/);
  assert.ok(marker);assert.equal(Number(marker[1]),ring.cx);assert.equal(Number(marker[2]),ring.cy);
  assert.ok(svg.indexOf('data-dose-ring')<svg.indexOf('data-jab-marker'));assert.ok(svg.indexOf('data-dose-ring')>svg.indexOf('stroke="var(--crosshair)"'));
  // In the planned part it circles the planned square (x is its left edge, 4 px from the centre).
  const planned=renderChart({...plot,crosshair:Date.parse('2026-12-20T11:00:00Z')}),square=planned.match(/<rect data-planned-marker="tirzepatide" x="([^"]*)" y="220"[^>]*><title>Planned: Tirzepatide, 1\.2 mg, 18 Dec 2026, 17:30<\/title><\/rect>/);
  assert.ok(square);assert.ok(near(Number(square[1])+4,rings(planned)[0].cx));
  // Across the whole range the ring is on the readout's dose, and absent before the first dose.
  const all=[...LOGGED,...PLANNED];
  for(let i=0;i<=120;i++){
    const time=plot.start+(plot.end-plot.start)*i/120,dose=all.filter(j=>j.at<=time).at(-1),found=rings(renderChart({...plot,crosshair:time}));
    if(!dose){assert.deepEqual(found,[],String(time));assert.deepEqual(doseLines(read(time)),[''],String(time));continue;}
    assert.equal(found.length,1,String(time));assert.ok(near(found[0].cx,xAt(plot,dose.at)),String(time));
    assert.ok(doseLines(read(time))[0].endsWith(formatDay(dose.at,settings,time,true)),String(time));
  }
  // The readout's dose out of view: no ring, even where an earlier dose would be drawn.
  const late={...plot,start:at('2026-12-11')+3600000};
  assert.deepEqual(rings(renderChart({...late,crosshair:NOW})),[]);assert.deepEqual(doseLines(read(NOW,late)),[`Dose: 1.2${NBSP}mg · Fri 11 Dec`]);
  // A crosshair outside the window is held at its edge, as the crosshair line is.
  assert.deepEqual(rings(renderChart({...plot,crosshair:plot.end+30*DAY})),rings(renderChart({...plot,crosshair:plot.end})));
});

test('dose-readout-1: marker titles, markers and the chart\'s other layers are unchanged by inspecting',()=>{
  const drawn=renderChart({...plot}),inspected=renderChart({...plot,crosshair:Date.parse('2026-11-14T11:00:00Z')});
  assert.deepEqual(markers(inspected),markers(drawn));
  assert.deepEqual(markers(drawn).map(m=>m.match(/<title>([^<]*)<\/title>/)[1]),[
    'Tirzepatide: 1.5 mg, 30 Oct 2026, 17:30','Tirzepatide: 1.5 mg, 5 Nov 2026, 17:30','Tirzepatide: 0.6 mg, 13 Nov 2026, 17:30','Tirzepatide: 1 mg, 20 Nov 2026, 17:30',
    'Tirzepatide: 1.2 mg, 27 Nov 2026, 17:30','Tirzepatide: 1.2 mg, 4 Dec 2026, 17:30','Tirzepatide: 1.2 mg, 11 Dec 2026, 17:30',
    'Planned: Tirzepatide, 1.2 mg, 18 Dec 2026, 17:30','Planned: Tirzepatide, 1.2 mg, 25 Dec 2026, 17:30','Planned: Tirzepatide, 1.2 mg, 1 Jan 2027, 17:30']);
  // Without the ring, the inspected chart is the plain chart plus the crosshair line and point, as before.
  const crosshair=inspected.match(/<line x1="[^"]*" x2="[^"]*" y1="30" y2="224" stroke="var\(--crosshair\)"\/><circle cx="[^"]*" cy="[^"]*" r="4\.5" stroke="var\(--paper\)" stroke-width="2" fill="var\(--series-0\)"\/>/)[0];
  assert.equal(inspected.replace(RING,'').replace(crosshair,''),drawn);
  assert.doesNotMatch(drawn,/data-dose|readout/);
});

test('dose-readout-1: Overview and the coach view show the line in the aria-live readout at first load, with no ring',()=>{
  const data=withLogs(plannerFixture()),home=renderHome(data,{now:FIXTURE_NOW});
  const readoutOf=html=>html.match(/<div id="readout" class="readout" aria-live="polite">([\s\S]*?)<\/div>\s*<div class="legend">/)[1];
  assert.deepEqual(doseLines(readoutOf(home)),[`Dose: 0.8${NBSP}mg · Mon 11 Mar`]);
  assert.doesNotMatch(home,/data-dose-ring/);
  const coach=renderHome({...data,view_context:{role:'watch',shared_name:'Alex'}},{now:FIXTURE_NOW});
  assert.deepEqual(doseLines(readoutOf(coach)),[`Dose: 0.8${NBSP}mg · Mon 11 Mar`]);
  // An inspected Overview (opts.crosshair, as app.js paints it) has the ring on the same dose.
  const inspected=renderHome(data,{now:FIXTURE_NOW,crosshair:FIXTURE_NOW-2*DAY});
  assert.equal((inspected.match(/data-dose-ring="semaglutide"/g)??[]).length,1);
});
