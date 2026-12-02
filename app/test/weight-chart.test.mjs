import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { weightTrend, dailyAverages, kgToUnit } from '../public/lib/logs.js';
import { renderWeight, renderWeightChart, renderWeightReadout, renderWeightKey, withEffectiveWeights } from '../public/lib/logs-ui.js';
import { renderKey } from '../public/lib/chart.js';
import { wallInstant } from '../public/lib/planner.js';
import { shell } from '../public/lib/render.js';
import { followedShell } from '../public/lib/coach-view.js';
import { TREND_NOW, TREND_ZONE, daysBefore, manual, person, handWeights, textWidth, wordsFit } from './weight-trend-fixtures.mjs';
import { weightTrendFixture, WEIGHT_TREND_NOW } from '../scripts/weight-trend-fixtures.mjs';

// Weight chart 1 (167a, 167b, 172a, 173a). Synthetic data only.
const plain=html=>html.replace(/<[^>]+>/g,'');
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const W=350,H=202;
// The chart's points as drawn: runs of [x,y] from the average path (a lone point ends in "l0,0").
const runs=svg=>{const d=svg.match(/<path class="weight-average" d="([^"]+)"/)?.[1];return d?d.split('M').filter(Boolean).map(run=>run.replace(' l0,0','').split(' L').map(p=>p.split(',').map(Number))):[];};
// Independent geometry: the chart's x and y for the weigh-ins it plots (as weightChartGeometry places them).
function geometry(data,width=W,height=H){
  const d=withEffectiveWeights(data),zone=d.settings.timezone,unit=d.settings.weight_unit??'kg';
  const times=d.weights.map(w=>w.date_only?wallInstant(w.entry_date,'12:00',zone):Date.parse(w.occurred_at)),values=d.weights.map(w=>kgToUnit(w.kg,unit));
  const start=Math.min(...times),end=Math.max(...times),min=Math.min(...values)-.5,max=Math.max(...values)+.5;
  return {d,zone,unit,start,end,x:t=>end===start?(width+42)/2:58+(t-start)/(end-start)*(width-74),y:v=>16+(max-v)/(max-min)*(height-74)};
}
// The "7-day average" fact as the Weight page computes it on day `day` (read at local noon that day).
const factOn=(weights,day,zone)=>weightTrend(weights,wallInstant(day,'12:00',zone),zone).average.kg;
function checkChart(name,data,{runCount,points}){
  const g=geometry(data),svg=renderWeightChart(g.d,{now:TREND_NOW,width:W,height:H}),drawn=runs(svg).flat();
  const averages=dailyAverages(g.d.weights,g.zone),shown=averages.filter(a=>a.kg!=null);
  assert.equal(runs(svg).length,runCount,name+': runs');assert.equal(drawn.length,points,name+': points');assert.equal(shown.length,points,name+': one point per day that meets the gate');
  shown.forEach((a,i)=>{
    // Every chart point equals the Change "7-day average" for that day, and sits at the day's local noon (within the plotted span).
    assert.equal(a.kg,factOn(g.d.weights,a.day,g.zone),`${name} ${a.day}: the fact's average`);
    const t=Math.min(g.end,Math.max(g.start,wallInstant(a.day,'12:00',g.zone)));
    assert.ok(Math.abs(drawn[i][0]-g.x(t))<0.006&&Math.abs(drawn[i][1]-g.y(kgToUnit(a.kg,g.unit)))<0.006,`${name} ${a.day}: position`);
  });
  for(const a of averages.filter(a=>a.kg==null))assert.equal(factOn(g.d.weights,a.day,g.zone),null,`${name} ${a.day}: gated in both`);
  // Weigh-ins stay as lighter dots, one per entry, and no line joins them.
  assert.equal((svg.match(/<circle cx="[^"]+" cy="[^"]+" r="3" fill="var\(--series-0\)" fill-opacity="\.5">/g)??[]).length,g.d.weights.length,name+': dots');
  assert.equal((svg.match(/<path /g)??[]).length,points?1:0,name+': only the average is a path');
  return {svg,averages};
}
const dayGap=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);

test('167a: the line is the 7-day average of the fact, one point per weigh-in day that meets the gate, at local noon',()=>{
  // Shown fixture: 22 weigh-in days; the five before 29 Oct have fewer than 4 of 7 days, the next 17 form one run.
  const {averages}=checkChart('shown',weightTrendFixture('shown'),{runCount:1,points:17});
  assert.deepEqual(averages.filter(a=>a.kg==null).map(a=>[a.day,a.count]),[['2026-09-05',1],['2026-10-20',1],['2026-10-25',2],['2026-10-26',3],['2026-10-28',3]]);
  assert.deepEqual([averages.find(a=>a.kg!=null).day,averages.at(-1).day],['2026-10-29','2026-11-21']);
  // lb: the same days, the y positions from the lb values.
  const lb=weightTrendFixture('shown');lb.settings.weight_unit='lb';checkChart('shown lb',lb,{runCount:1,points:17});
  // Every other day for 27 days (D-27..D-1): 4 of 7 days from the fourth weigh-in on.
  checkChart('every other day',person(handWeights()),{runCount:1,points:11});
  // Garmin and Manual on one day: the day weight is Peakfade's selected one (Manual), so is the average.
  const garmin=(day,value)=>({id:'garmin-weight-'+day,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'weight',local_date:day,timezone:TREND_ZONE,value,unit:'kg',original_value:value,original_unit:'kg',hrv_type:null,observed_at:day+'T05:30:00.000Z'});
  const mixed=person([manual('m-late',daysBefore(1),82)],{api_enabled:true,garmin_enabled:true,daily_metric_values:[0,1,2,3,4].map(n=>garmin(daysBefore(n),85))});
  const {averages:g}=checkChart('Garmin',mixed,{runCount:1,points:2});
  assert.deepEqual(g.map(a=>[a.day,a.kg]),[['2026-11-17',null],['2026-11-18',null],['2026-11-19',null],['2026-11-20',(85+85+85+82)/4],['2026-11-21',(85+85+85+82+85)/5]]);
});

test('167b: no line across a gap; dots only where no day meets the gate; a single weigh-in is one dot',()=>{
  // Ten daily weigh-ins, ten days without, then six daily ones: the line breaks and resumes on the fourth day back.
  const days=[...Array.from({length:10},(_,i)=>25-i),...Array.from({length:6},(_,i)=>5-i)];
  const gap=person(days.map((n,i)=>manual('g'+i,daysBefore(n),85-i*0.1)));
  const {averages}=checkChart('gap',gap,{runCount:2,points:7+3});
  assert.deepEqual(averages.filter(a=>a.kg==null).map(a=>a.count),[1,2,3,1,2,3]);
  // A run joins only consecutive weigh-in days that both meet the gate: never more than 7 days apart (here at most 4).
  for(const fixture of [gap,weightTrendFixture('shown'),person(handWeights())]){
    const a=dailyAverages(withEffectiveWeights(fixture).weights,TREND_ZONE);
    for(let i=1;i<a.length;i++)if(a[i].kg!=null&&a[i-1].kg!=null)assert.ok(dayGap(a[i-1].day,a[i].day)<=4,a[i].day);
  }
  // Every third day: at most 3 of 7 days, so dots only, and the legend has no line entry.
  const sparse=person(Array.from({length:10},(_,i)=>manual('s'+i,daysBefore(27-3*i),84)));
  checkChart('every third day',sparse,{runCount:0,points:0});assert.doesNotMatch(renderWeightKey(sparse),/7-day average/);
  // The gated fixture (9 of 28, at most 3 of 7) and one weigh-in: dots only.
  checkChart('gated',weightTrendFixture('gated'),{runCount:0,points:0});
  const one=checkChart('one',weightTrendFixture('one'),{runCount:0,points:0});assert.match(one.svg,/aria-label="Weight in kg over time: weigh-ins as dots\. Circles along the bottom mark logged doses\."/);
  // A lone qualifying day between gated ones is drawn as a dot of the line (a zero-length round-capped segment).
  // 17 Nov is the fourth day in a row (a point); 18-20 Nov have fewer; the next weigh-in, 12 Nov... is 9 days later.
  const lone=person([...[20,19,18,17].map(n=>manual('l'+n,daysBefore(n),80)),manual('far',daysBefore(9),81)]);
  const svg=renderWeightChart(withEffectiveWeights(lone),{now:TREND_NOW,width:W,height:H});
  assert.match(svg,/<path class="weight-average" d="M[\d.]+,[\d.]+ l0,0"[^>]*stroke-linecap="round"/);
  // The dose row and the y range from the weigh-ins are as before.
  assert.match(renderWeightChart(withEffectiveWeights(weightTrendFixture('shown')),{now:WEIGHT_TREND_NOW}),/<text class="axis weight-jab-label" x="4" y="168">Doses<\/text><circle data-weight-jab="[^"]+" cx="[^"]+" cy="164" r="3" fill="var\(--text\)">/);
});

test('167a readout: the weigh-in, then that day\'s 7-day average when its gate is met, then the time; parts never break',()=>{
  const shown=weightTrendFixture('shown');
  // Before: "82.7 kg · Sat 21 Nov 2026, 07:29 CET".
  assert.equal(plain(renderWeightReadout(shown)),'82.7\u00a0kg · 7-day average 82.9\u00a0kg · Sat 21 Nov 2026, 07:29 CET');
  assert.equal(renderWeightReadout(shown),'<span class="weight-readout-parts"><span>82.7\u00a0kg</span><span><span class="weight-readout-sep"> · </span>7-day average 82.9\u00a0kg</span><span><span class="weight-readout-sep"> · </span>Sat 21 Nov 2026, 07:29 CET</span></span>');
  // The morning entry of 20 Nov (the evening one counts) shows the same day's average.
  const part=id=>plain(renderWeightReadout(shown,id)).match(/7-day average [\d.]+\u00a0kg/)?.[0];
  assert.ok(part('trend-1'));assert.equal(part('trend-1'),part('trend-1-evening'));
  // A day below its minimum: no average part.
  assert.equal(plain(renderWeightReadout(shown,'trend-26')),'83.9\u00a0kg · Mon 26 Oct 2026, 07:11 CET');
  for(const state of ['gated','one'])assert.doesNotMatch(renderWeightReadout(weightTrendFixture(state)),/7-day average/,state);
  const lb=weightTrendFixture('shown');lb.settings.weight_unit='lb';
  assert.equal(plain(renderWeightReadout(lb)),`${Number((82.7/0.45359237).toFixed(3)).toLocaleString('en-GB',{maximumFractionDigits:3})}\u00a0lb · 7-day average ${(82.9/0.45359237).toFixed(1)}\u00a0lb · Sat 21 Nov 2026, 07:29 CET`);
  // Wrap behaviour unchanged: each part is nowrap, its separator leads it and is clipped when it wraps.
  for(const rule of ['.weight-readout-parts{display:flex;flex-wrap:wrap;margin-left:-1.5em}','.weight-readout-parts>span{white-space:nowrap}','.weight-readout-parts>span:first-child{margin-left:1.5em}','.weight-readout-sep{display:inline-block;width:1.5em;text-align:center}'])assert.ok(css.includes(rule),rule);
});

test('167a legend in the Level graph style, the chart name, and the same chart for coaches and on Wellness',()=>{
  const line='<span class="series-0"><svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><line x1="1" x2="27" y1="6" y2="6" stroke="var(--series-0)" stroke-width="2.5"/></svg>7-day average</span>';
  const dots='<span class="muted"><svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><circle cx="14" cy="6" r="3" fill="var(--series-0)" fill-opacity=".5"/></svg>Weigh-ins</span>';
  assert.equal(renderWeightKey(weightTrendFixture('shown')),`<div class="legend weight-key">${line}${dots}</div>`);
  for(const state of ['gated','one'])assert.equal(renderWeightKey(weightTrendFixture(state)),`<div class="legend weight-key">${dots}</div>`,state);
  assert.equal(renderWeightKey(person([])),'');
  // The Level graph's key uses the same container, symbol box and series/muted spans.
  const level=renderKey([{name:'Semaglutide'}]);for(const part of ['<div class="legend">','<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true">','<span class="series-0">','<span class="muted">'])assert.ok(level.includes(part),part);
  const html=renderWeight(weightTrendFixture('shown'),{now:WEIGHT_TREND_NOW});
  assert.match(html,/<div id="weight-chart"[^>]*><svg class="weight-chart"[\s\S]*?<\/svg><\/div><div class="legend weight-key">/,'below the chart');
  assert.match(html,/aria-label="Weight in kg over time: the 7-day average as a line and weigh-ins as dots\. Circles along the bottom mark logged doses\."><title>Weight history: 7-day average and weigh-ins, with logged dose markers<\/title>/);
  // No goal line and no other new text: the SVG holds only gridlines, axis labels, dots, the average, doses and dates.
  assert.doesNotMatch(html,/[Gg]oal<\/text>|class="weight-goal-line"/);
  for(const role of ['watch','planning']){
    const data=weightTrendFixture('shown');data.view_context={id:'coach:synthetic-chart',role,shared_name:'Alex',picker_code:'K4P8',link_version:1,subject_revision:0};
    const coach=followedShell(shell(renderWeight(data,{now:WEIGHT_TREND_NOW}),'weight'),data.view_context,[]);
    assert.ok(coach.includes(`<div class="legend weight-key">${line}${dots}</div>`)&&/<path class="weight-average"/.test(coach),role);
  }
  assert.ok(renderWeight(weightTrendFixture('shown'),{now:WEIGHT_TREND_NOW,section:true}).includes('<div class="legend weight-key">'),'Wellness section');
});

test('limit: the chart\'s last point is the last weigh-in day\'s average; without a weigh-in today the Change value can differ',()=>{
  // Weigh-ins on D-9..D-3: the last chart point is D-3's average (7 days); today's fact uses D-6..D (4 days, D-6..D-3).
  const data=person(Array.from({length:7},(_,i)=>manual('w'+i,daysBefore(9-i),80+i*0.5)));
  const last=dailyAverages(data.weights,TREND_ZONE).at(-1),fact=weightTrend(data.weights,TREND_NOW,TREND_ZONE).average;
  assert.deepEqual([last.day,last.count,fact.count],['2026-11-18',7,4]);assert.notEqual(last.kg,fact.kg);
  assert.equal(last.kg,(80+80.5+81+81.5+82+82.5+83)/7);assert.equal(fact.kg,(81.5+82+82.5+83)/4);
});

// A bounded source cascade (no browser): rules active at one layout width, comments removed.
function active(width){
  const out=[],visit=text=>{text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){const open=text.indexOf('{',start);if(open<0)break;let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){if(selector.includes('prefers-color-scheme')||selector.startsWith('@supports'))continue;const min=selector.match(/min-width:(\d+)px/),max=selector.match(/max-width:(\d+)px/);if((!min||width>=+min[1])&&(!max||width<=+max[1]))visit(body);}
      else out.push({selectors:selector.split(',').map(s=>s.trim()),values:Object.fromEntries(body.split(';').filter(v=>v.includes(':')).map(v=>{const i=v.indexOf(':');return [v.slice(0,i).trim(),v.slice(i+1).trim()];}))});}};
  visit(css);return selector=>Object.assign({},...out.filter(r=>r.selectors.includes(selector)).map(r=>r.values));
}
// The main navigation laid out with the glyph model: 14 px, weight 500 (5% wider), greedy rows when it may wrap.
function nav(viewport,scale,source=active){
  const layout=viewport/scale,style=source(layout),navStyle=style('.sidebar nav'),link=style('.sidebar nav a');
  const content=layout-40,size=parseFloat(link['font-size']),gap=parseFloat(String(navStyle.gap).split(' ').at(-1)),wrap=navStyle['flex-wrap']==='wrap';
  const items=['Overview','Logbook','Plan','Settings'].map(text=>textWidth(text,size)*1.05),rows=[[]];
  for(const item of items){const row=rows.at(-1),used=row.reduce((s,w)=>s+w,0)+gap*row.length;if(wrap&&row.length&&used+gap+item>content)rows.push([item]);else row.push(item);}
  return {content,gap,wrap,rows:rows.map(r=>r.reduce((s,w)=>s+w,0)+gap*(r.length-1)),padding:link.padding,size};
}
test('172a: the main navigation fits without clipping at 360 and 390 px at 100% and 130%; normal sizes and laptop unchanged',()=>{
  assert.ok(css.includes('@media(max-width:300px){.sidebar nav{flex-wrap:wrap;gap:0 12px}}'));
  for(const viewport of [360,390])for(const scale of [1,1.3]){
    const n=nav(viewport,scale),label=`${viewport} px ${Math.round(scale*100)}%`;
    for(const row of n.rows)assert.ok(row<=n.content,`${label}: a row is ${row.toFixed(1)} of ${n.content.toFixed(1)} px`);
    // Links keep their size and padding; at 100% it is one row with the 24 px gap, as before.
    assert.deepEqual([n.size,n.padding],[14,'8px 0'],label);
    if(scale===1)assert.deepEqual([n.wrap,n.gap,n.rows.length],[false,24,1],label);else assert.deepEqual([n.wrap,n.gap],[true,12],label);
  }
  // Negative control: without the rule (the live CSS) 360 px at 130% puts all four in one 24 px-gap row that overflows: Settings clipped.
  const before=layout=>{const s=active(layout);return selector=>selector==='.sidebar nav'?{...s(selector),'flex-wrap':undefined,gap:'24px'}:s(selector);};
  const old=nav(360,1.3,before);assert.ok(old.rows.length===1&&old.rows[0]>old.content,`${old.rows[0].toFixed(1)} > ${old.content.toFixed(1)}`);
  // Laptop: the rule never applies; 44 px link height stays.
  for(const width of [761,1000,1440]){const s=active(width);assert.equal(s('.sidebar nav')['flex-wrap'],undefined,String(width));assert.equal(s('.sidebar nav a')['min-height'],'44px',String(width));}
});

test('173a: "Not enough entries" uses the small style at every width; no break inside a word at 360 and 390 px, 100% and 130%',()=>{
  const rule='.page-weight .weight-facts dd.no-value{font-size:15px;line-height:1.5;padding-top:4px}',at=css.indexOf(rule);
  assert.ok(at>0);assert.equal(css.indexOf(rule,at+1),-1,'once');
  let depth=0;for(const c of css.slice(0,at).replace(/\/\*[\s\S]*?\*\//g,''))depth+=c==='{'?1:c==='}'?-1:0;assert.equal(depth,0,'top level, not inside a media query');
  for(const width of [360,390,761,1440])assert.equal(active(width)('.page-weight .weight-facts dd.no-value')['font-size'],'15px',String(width));
  const text='Not enough entries',column=(viewport,scale)=>{const layout=viewport/scale;return (layout-40-(layout<=300?12:20))/2;};
  for(const viewport of [360,390])for(const scale of [1,1.3]){
    const space=column(viewport,scale);assert.ok(wordsFit(text,15,space),`${viewport} ${scale}: words fit`);
    if(scale===1)assert.ok(textWidth(text,15)<=space,`${viewport} px 100%: one line (${textWidth(text,15).toFixed(1)} of ${space.toFixed(1)} px)`);
  }
  // Negative control: at the 25 px value size it needs two lines at 360 px (what Daniel saw).
  assert.ok(textWidth(text,25)>column(360,1));
  const page=renderWeight(weightTrendFixture('gated'),{now:WEIGHT_TREND_NOW});assert.match(page,/<dd class="no-value">Not enough entries<\/dd>/);
});

test('tidy: the automatic-sync hint comment states the decided words',()=>{
  const source=readFileSync(new URL('../public/lib/metric-ui.js',import.meta.url),'utf8').split('\n')[13];
  assert.equal(source,'// The whole hint is one link; its decided words ("Set up automatic sync") live here only.');
});
