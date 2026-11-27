import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceFixture, now, day } from '../scripts/weight-source-previews.mjs';
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight, renderWeightReadout, renderAllLogs } from '../public/lib/logs-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: the Plan calendar and Recap cells open the same shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
const planDay=recapDay;
import { detail } from '../public/lib/coach-view.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { renderHome, settingsView } from '../public/lib/render.js';
import { valueSources, titleLines } from '../public/lib/intervals-ui.js';

const opts={now,periodNow:now},line=text=>`<p class="source-attribution">${text}</p>`;
const body=html=>html.replace(/<p class="source-attribution">[^<]*<\/p>/g,'');
const names=/· (?:Manual|Garmin|Intervals\.icu|Desk scale)|class="measurement-source"|<sup>/;
function asSource(id,label){
  const base=sourceFixture(),rows=base.daily_metric_values.map(r=>({...r,source_id:id,source_label:label,
    source_kind:id==='manual'?'manual':id==='key:scale'?'api_key':'provider'}));
  return withEffectiveWeights({...base,weights:[],raw_weights:[],daily_metric_values:rows});
}
for(const [id,label] of [['manual','Manual'],['garmin','Garmin'],['intervals','Intervals.icu'],['key:scale','Desk scale']]){
  test(label+' values are clean in summaries, grid names, tiles, history and charts and identifiable on the opened day',()=>{
    const d=asSource(id,label),w=d.weights.find(w=>w.entry_date===day);
    const expected=id==='manual'?'':line('Includes data from '+label)+(id==='intervals'?line(d.intervals_note):'');
    for(const html of [renderWellness(d,opts),renderRecap(d,opts),renderPlan(d,opts),renderWeight(d,opts),renderHome(d,opts),renderAllLogs(d,opts)]){
      if(expected)assert.ok(html.includes(expected));else assert.doesNotMatch(html,/class="source-attribution"/);
      assert.doesNotMatch(body(html),names);
      if(id!=='manual')assert.ok(!body(html).includes(label),'only the title names '+label);
    }
    assert.doesNotMatch(renderWeightReadout(d,w.id),names);
    const selected=renderAllLogs(d,{...opts,date:day});
    for(const html of [planDay(d,day,opts),recapDay(d,day,opts),selected,detail({...d,view_context:{shared_name:'Alex',role:'watch',picker_code:'TEST'}},'weight',w.id)]){
      if(expected)assert.ok(html.includes(expected));
      assert.ok(body(html).includes(label));
    }
    assert.doesNotMatch(selected.slice(selected.indexOf('id="logs-2026-11-24"')),names,'older date groups stay clean');
  });
}
test('title lines follow displayed values, preserve the note switch and escape joined key names',()=>{
  const d=sourceFixture(),key={source_id:'key:1',source_label:'A & B'},other={source_id:'key:2',source_label:'Scale <2>'};
  const namedManual=asSource('key:scale','Manual');
  assert.ok(renderWeight(namedManual,opts).includes(line('Includes data from Manual')),'an automatic scale can be named Manual');
  const sources=valueSources(d,[key,other,key,...d.daily_metric_values]);
  assert.equal(titleLines(d,sources),line('Includes data from Garmin')+line('Includes data from Intervals.icu')+line('Includes data from A &amp; B and Scale &lt;2&gt;'));
  assert.equal(titleLines({...d,intervals_note:null},sources),line('Includes data from Garmin')+line('Includes data from Intervals.icu')+line('Includes data from A &amp; B and Scale &lt;2&gt;'));
  assert.doesNotMatch(planDay(d,'2026-11-21',opts),/class="source-attribution"/);
  assert.doesNotMatch(renderAllLogs(d,{...opts,filter:'jab'}),/class="source-attribution"/);
  // The imported weight on another day must not leak into the selected Manual group.
  const selected=renderAllLogs(d,{...opts,date:'2026-11-21'});
  assert.match(body(selected),/81\.8\u00a0kg<\/span> · Manual/);
  assert.doesNotMatch(body(renderAllLogs(d,{...opts,date:'2026-11-26'})),names,'no group matches a missing date');
  const inventory=renderMetricSettings(d);
  assert.ok(inventory.includes(line(d.intervals_note)));assert.ok(!inventory.includes(line('Includes data from Garmin')));
  assert.ok(!inventory.includes(line('Includes data from Intervals.icu')));
  assert.match(inventory,/<strong>Garmin<\/strong>/);
  const profile=settingsView(d,{tab:'general',now}).html.split('id="settings-tab-general"')[1].split('id="settings-tab-')[0];
  assert.match(profile,/Latest weight 81\.1\u00a0kg/);
  assert.doesNotMatch(profile,/class="source-attribution"|· Garmin|· Intervals\.icu/);
});
test('five standalone review pages use the requested frames, data, headings and inert markup',()=>{
  const names=['01-wellness-phone','02-weight-readout-desktop-dark','03-day-view-phone','04-plan-day-phone','05-all-entries-desktop'];
  const pages=names.map((name,i)=>{
    const html=readFileSync(new URL('../../previews/weight-sources/'+name+'.html',import.meta.url),'utf8');
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.doesNotMatch(html,/<script\b|<form\b|<(?:link|img|iframe)\b[^>]*(?:href|src)="(?:https?:|\/)|\d(?:dvh|svh|lvh|vh|vmin|vmax)\b|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    assert.ok(html.includes('--preview-width:'+([1,4].includes(i)?1440:390)+'px'));
    assert.ok(html.includes('data-theme="'+(i===1?'dark':'light')+'"'));
    return html.split('<body>')[1];
  });
  const d=sourceFixture(),both=line('Includes data from Garmin')+line('Includes data from Intervals.icu');
  assert.ok(pages[0].includes('<h1>Wellness</h1>'+both));
  assert.ok(pages[0].indexOf('id="wellness-weight"')<pages[0].indexOf('id="wellness-signals"'));
  assert.match(pages[1],/weight-readout-parts"><span>81\.2\u00a0kg<\/span>[\s\S]*?24 Nov 2026/);
  const desktop=pages[1],before=desktop.indexOf('<h3>Before</h3>'),after=desktop.indexOf('<h3>After</h3>');
  assert.ok(desktop.indexOf('MCP chart comparison')>0&&before>0&&after>before);
  const prior=desktop.slice(before,after),current=desktop.slice(after,desktop.indexOf('<section class="panel weight-entries">'));
  assert.match(prior,/weight-readout-parts"><span>81\.2\u00a0kg · Intervals\.icu<\/span>/);
  assert.match(current,/weight-readout-parts"><span>81\.2\u00a0kg<\/span>/);
  assert.match(prior,/<title>2026-11-24: 81\.2\u00a0kg · Intervals\.icu<\/title>/);
  assert.match(current,/<title>2026-11-24: 81\.2\u00a0kg<\/title>/);
  for(const [sample,version] of [[prior,'before'],[current,'after']]){
    assert.ok(sample.includes('id="mcp-'+version+'-level"')&&sample.includes('aria-describedby="mcp-'+version+'-weight-readout"'));
    assert.ok(sample.includes('7-day average 81.5\u00a0kg')&&sample.includes('Tue 24 Nov 2026'));
    assert.ok(sample.includes('Latest weight: 81.2 kg (Intervals.icu).'),'the MCP text still identifies the source');
  }
  // 410a: Wellness (03) and Plan (04) open the same day view. 418a: a body value appears once, under
  // Measurements or in its Wellness signals line, always with its source.
  for(const page of [pages[2],pages[3]]){
    const opened=page.split('<dialog id="day-view"')[1];
    assert.ok(opened.includes(both));
    assert.match(opened,/81\.1 kg<\/span> · Garmin/);
    assert.match(opened,/7 h 30 min(?:<\/span><span class="measurement-source">| · )Intervals\.icu/);assert.equal(opened.split('7 h 30 min').length-1,1);
    assert.match(opened,/54 ms · RMSSD(?:<\/span><span class="measurement-source">| · )Manual/);assert.equal(opened.split('54 ms · RMSSD').length-1,1);
    assert.match(opened,/Check-in<\/strong> · <span class="entry-unit">Feel: OK<\/span> · Manual/);
  }
  // Negative control: the old Recap pop-up weight line ("81.1 kg · Garmin" in one paragraph) is gone.
  const opened=pages[2].split('<dialog id="day-view"')[1];
  assert.doesNotMatch(opened,/81\.1\u00a0kg · Garmin/);
  assert.doesNotMatch(pages[3],/<dialog id="day-menu"|<dialog id="recap-day-dialog"/);
  assert.match(pages[3].split('<dialog id="day-view"')[1],/81\.1\u00a0kg<\/span> · Garmin/);
  assert.doesNotMatch(body(pages[4]),/· (?:Manual|Garmin|Intervals\.icu)/);
});
