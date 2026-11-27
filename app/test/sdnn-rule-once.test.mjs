import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { signalContext,SDNN_RULE } from '../public/lib/wellness-signals.js';
import { localDate } from '../public/lib/planner.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap and Wellness cells open the shared day view. 418a: its help paragraph is one link.
const dayView=(data,day,options)=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
const HELP_LINK='<p class="fine"><a href="#sources/wellness">How Body status works</a></p>';
import { renderWellness } from '../public/lib/wellness.js';
import { followedShell } from '../public/lib/coach-view.js';
import { shell } from '../public/lib/render.js';
import { SIGNAL_HELP,SDNN_SIGNAL_NOTE } from '../public/lib/metric-ui.js';
import { signalsFixture,SIGNALS_NOW,SIGNAL_VARIANTS } from '../scripts/signals-fixtures.mjs';
import { importsFixture,IMPORT_NOW } from '../scripts/api-imports-fixtures.mjs';
import { MCP_INSTRUCTIONS } from '../server/mcp.js';

// Body status 4 (143a): every screen that shows an SDNN-based HRV signal says Peakfade's SDNN rule once.
// A statement is counted in the text people see: tags, and so the cells' accessible names, are removed.
// A value's type label ("ms · SDNN") is not a statement; any other visible SDNN sentence is reported.
const CAPTION="Signals: Peakfade's SDNN rule, not Section 11's.";
const visibleText=html=>html.replace(/<[^>]*>/g,' ').replaceAll('&#39;',"'").replaceAll('&amp;','&');
const count=(text,needle)=>text.split(needle).length-1;
const sdnnRuleMentions=html=>{const text=visibleText(html);return count(text,CAPTION)+count(text,SDNN_SIGNAL_NOTE);};
const otherSdnnText=html=>visibleText(html).replaceAll(CAPTION,'').replaceAll(SDNN_SIGNAL_NOTE,'').replace(/· SDNN\b/g,'').match(/[^.]*SDNN[^.]*/g)??[];
const escaped=text=>text.replaceAll("'",'&#39;');
const week={now:SIGNALS_NOW,period:'week',anchor:''},month={...week,period:'month'};
const coach=data=>({...data,view_context:{id:'coach:00000000-0000-4000-8000-000000000019',shared_name:'Alex',coach_rename:null,picker_code:'S1G9',role:'watch',link_version:1,subject_revision:1,checked_at:SIGNALS_NOW}});
const hrvSection=html=>html.match(/<section class="recap-metric measurement-metric"><h3>HRV[\s\S]*?<\/section>/)?.[0]??'';
const keyHelp=html=>html.match(/<p class="fine signal-help">[^<]*<\/p>/g)??[];
const wellnessPage=(data,options=week)=>{const page=shell(renderWellness(data,{...options,periodNow:SIGNALS_NOW}),'wellness');return data.view_context?followedShell(page,data.view_context,[]):page;};

test('Recap grid with SDNN signals (week, month, owner, coach, imported values): one statement, the line under the HRV heading',()=>{
  const sdnn=signalsFixture('sdnn');
  for(const [name,html] of [['week',renderRecap(sdnn,week)],['month',renderRecap(sdnn,month)],['coach week',followedShell(shell(renderRecap(coach(sdnn),week),'recap'),coach(sdnn).view_context,[])],['imported',renderRecap(importsFixture(),{now:IMPORT_NOW,anchor:'2026-11-15'})]]){
    assert.equal(sdnnRuleMentions(html),1,name);assert.deepEqual(otherSdnnText(html),[],name);
    assert.match(hrvSection(html),/^<section class="recap-metric measurement-metric"><h3>HRV <span class="measurement-unit">[^<]*<\/span><\/h3><p class="fine">[^<]*<\/p><p class="fine signal-rule">Signals: Peakfade&#39;s SDNN rule, not Section 11&#39;s\.<\/p>/,name+': under the HRV heading');
    assert.deepEqual(keyHelp(html),[`<p class="fine signal-help">${escaped(SIGNAL_HELP)}</p>`],name+': the key help has no SDNN sentence');
  }
  // Negative control: the round 3 key help (constant plus the SDNN sentence) would count twice.
  const html=renderRecap(sdnn,week),doubled=html.replace(escaped(SIGNAL_HELP),escaped(SIGNAL_HELP)+' '+escaped(SDNN_SIGNAL_NOTE));
  assert.equal(sdnnRuleMentions(doubled),2);
});
test('Wellness page with SDNN signals (week, month, owner, coach): one statement, the line under the HRV heading',()=>{
  const sdnn=signalsFixture('sdnn');
  for(const [name,html] of [['week',wellnessPage(sdnn)],['month',wellnessPage(sdnn,month)],['coach',wellnessPage(coach(sdnn))]]){
    assert.equal(sdnnRuleMentions(html),1,name);assert.deepEqual(otherSdnnText(html),[],name);
    assert.match(hrvSection(html),/<p class="fine signal-rule">Signals: Peakfade&#39;s SDNN rule, not Section 11&#39;s\.<\/p>/,name);
    assert.deepEqual(keyHelp(html),[`<p class="fine signal-help">${escaped(SIGNAL_HELP)}</p>`],name);
  }
});
test('day view of an SDNN day: one statement, in the HRV row; its help is one link with no SDNN sentence',()=>{
  const sdnn=signalsFixture('sdnn');
  for(const [name,data] of [['owner',sdnn],['coach',coach(sdnn)]])for(const day of ['2026-11-17','2026-11-18']){
    const html=dayView(data,day,{...week,staticOpen:true});
    assert.equal(sdnnRuleMentions(html),1,name+' '+day);assert.deepEqual(otherSdnnText(html),[],name+' '+day);
    assert.match(html,new RegExp(`<dt>HRV</dt><dd><span class="signal-badge signal-[a-z]+">[^]*?${escaped(SDNN_SIGNAL_NOTE).replace(/[()]/g,'\\$&')}</dd>`),name+' '+day+': in the HRV row');
    assert.deepEqual(keyHelp(html),[],name+' '+day);assert.equal(html.split(HELP_LINK).length-1,1,name+' '+day);
  }
  // A nearby day whose SDNN value gives no signal (outside 10 to 250 ms) shows no SDNN-based signal and no statement.
  const none=dayView(sdnn,'2026-11-19',week);assert.match(none,/HRV outside 10 to 250 ms\./);assert.equal(sdnnRuleMentions(none),0);
});
test('screens without an SDNN-based signal say no SDNN rule: an rMSSD person on Recap, Wellness and the day view',()=>{
  const rmssd=signalsFixture();
  for(const [name,html] of [['recap week',renderRecap(rmssd,week)],['recap month',renderRecap(rmssd,month)],['wellness',wellnessPage(rmssd)],['day view',dayView(rmssd,'2026-11-18',week)]]){
    assert.ok(/class="fine signal-help"/.test(html)||html.includes(HELP_LINK),name+' shows signals');
    assert.equal(sdnnRuleMentions(html),0,name);assert.doesNotMatch(visibleText(html),/SDNN/,name);assert.doesNotMatch(html,/signal-rule/,name);
  }
});
test('the line under the HRV heading appears exactly when the period has a coloured SDNN HRV signal on a reached day (p.days and selections agree)',()=>{
  const sdnn=signalsFixture('sdnn'),future=signalsFixture();
  // An SDNN value from a second source only on a day not reached yet (21 Nov in the week of 16 Nov).
  future.metric_sources.push({id:'key:watch',kind:'api_key',label:'Apple Health',hrv_type:'SDNN',created_at:SIGNALS_NOW});
  future.daily_metric_values.push({...future.daily_metric_values.find(r=>r.metric==='hrv'),id:'future-sdnn',source_id:'key:watch',source_label:'Apple Health',local_date:'2026-11-21',value:60,original_value:60,hrv_type:'SDNN'});
  // Manual rMSSD values on 17 to 19 Nov beside the SDNN ones: those days compare rMSSD (Section 11).
  const mixed=signalsFixture('sdnn');for(const day of ['2026-11-17','2026-11-18','2026-11-19'])mixed.daily_metric_values.push({...mixed.daily_metric_values.find(r=>r.metric==='hrv'&&r.local_date===day),id:'manual-'+day,source_id:'manual',source_kind:'manual',source_label:'Manual',value:48,original_value:48,hrv_type:'RMSSD'});
  const cases=[...['','2026-11-09','2026-11-02','2026-10-12','2026-10-05','2026-09-28'].map(anchor=>['sdnn week '+anchor,sdnn,{...week,anchor}]),['sdnn month',sdnn,month],['sdnn October',sdnn,{...month,anchor:'2026-10-01'}],
    ['future SDNN only',future,week],['mixed week',mixed,week],['mixed month',mixed,month],['imported week',importsFixture(),{now:IMPORT_NOW,anchor:'2026-11-15'}],['imported month',importsFixture(),{now:IMPORT_NOW,anchor:'2026-11-15',period:'month'}]];
  const seen=new Set();
  for(const [name,data,options] of cases){
    const html=renderRecap(data,options),days=[...html.matchAll(/data-recap-cell="measurement-hrv-(\d{4}-\d{2}-\d{2})"/g)].map(m=>m[1]);
    const ctx=signalContext(data,{now:options.now}),today=localDate(options.now,data.settings.timezone);
    const expected=days.some(day=>day<=today&&ctx.day(day).hrv.rule===SDNN_RULE&&ctx.day(day).hrv.status!=='unavailable');
    assert.ok(days.length>=7,name);seen.add(expected);
    assert.equal(hrvSection(html).includes('class="fine signal-rule"'),expected,name+': the line');
    assert.equal(sdnnRuleMentions(html),expected?1:0,name+': statements');
    if(expected)assert.match(html,/class="fine signal-help"/,name+': the key is shown with the line');
  }
  assert.deepEqual([...seen].sort(),[false,true],'both outcomes are exercised');
});
test('previews: no page or dialog says the SDNN rule twice; the SDNN-only Recap says it once and the rMSSD ones not at all',()=>{
  const directory=new URL('../../preview/',import.meta.url),surfaces=html=>{const style=html.replace(/<style>[\s\S]*?<\/style>/g,''),i=style.indexOf('<div class="static-overlay">');return i<0?[style]:[style.slice(0,i),style.slice(i)];};
  const names=readdirSync(directory).filter(name=>name.endsWith('.html'));assert.ok(names.length>2000);
  let stated=0;
  for(const name of names)for(const part of surfaces(readFileSync(new URL(name,directory),'utf8'))){const n=sdnnRuleMentions(part);assert.ok(n<=1,name);stated+=n;}
  assert.ok(stated>=40,'the SDNN screens are covered');
  for(const {name,kind} of SIGNAL_VARIANTS)assert.equal(sdnnRuleMentions(readFileSync(new URL(name+'.html',directory),'utf8')),kind==='sdnn'?1:0,name);
});
// 147a and 148a: no grid cell name repeats the SDNN rule, the heading line still states it, and the
// MCP instructions and README describe the rule without "(Apple)".
const cellNames=html=>[...html.matchAll(/<button type="button" class="measurement-day[^"]*" data-recap-day="[^"]+" data-recap-cell="measurement-[^"]+"[^>]*aria-label="([^"]*)"/g)].map(m=>m[1]);
test('147a: grid cell names never mention the SDNN rule while the line under the HRV heading still does',()=>{
  const sdnn=signalsFixture('sdnn');
  // The reviewed run, as SDNN values: coloured cells with persistence ("3 days in a row").
  const run=signalsFixture('run');run.metric_sources=run.metric_sources.map(s=>({...s,hrv_type:'SDNN'}));for(const r of run.daily_metric_values)if(r.metric==='hrv')r.hrv_type='SDNN';
  const screens=[['recap week',renderRecap(sdnn,week)],['recap month',renderRecap(sdnn,month)],['wellness',wellnessPage(sdnn)],['coach recap',followedShell(shell(renderRecap(coach(sdnn),week),'recap'),coach(sdnn).view_context,[])],
    ['imported',renderRecap(importsFixture(),{now:IMPORT_NOW,anchor:'2026-11-15'})],['sdnn run',renderRecap(run,week)]];
  for(const [name,html] of screens){
    const names=cellNames(html),hrv=names.filter(n=>/: HRV, /.test(n)&&/Wellness signal: (within|low|very low)/.test(n));
    assert.ok(hrv.length>=3,name+': coloured SDNN HRV cells');
    for(const label of names)assert.doesNotMatch(label,/rule|Peakfade/,name+': '+label);
    // Everything else stays: date, metric, value with type, signal words and persistence.
    for(const label of hrv)assert.match(label,/^\d{1,2} (Oct|Nov): HRV, \d+(\.\d+)? ms · SDNN\. Wellness signal: (within your normal|low|very low)(, \d+ days in a row)?\. View day details\.$/,name+': '+label);
    assert.ok(hrvSection(html).includes('<p class="fine signal-rule">Signals: Peakfade&#39;s SDNN rule, not Section 11&#39;s.</p>'),name+': the heading line stays');
  }
  assert.ok(cellNames(renderRecap(run,week)).includes('18 Nov: HRV, 30 ms · SDNN. Wellness signal: very low, 3 days in a row. View day details.'),'persistence kept');
  // The day view keeps its 146a sentence once.
  assert.equal(sdnnRuleMentions(dayView(sdnn,'2026-11-18',week)),1);
  // Negative control: the round 5 cell name would be caught.
  assert.match("18 Nov: HRV, 38 ms · SDNN · Apple Health. Wellness signal: well off your 7-day normal (Peakfade's SDNN rule).",/rule|Peakfade/);
});
test('148a: the MCP instructions and the README describe the SDNN rule without "(Apple)"',()=>{
  assert.ok(!MCP_INSTRUCTIONS.includes('(Apple)')&&!MCP_INSTRUCTIONS.includes('Apple'));
  assert.ok(MCP_INSTRUCTIONS.includes('Results with rule peakfade_sdnn_extension use the same rule on SDNN against an SDNN-only baseline; they are not Section 11 values and are not comparable with rMSSD.'));
  const readme=readFileSync(new URL('../README.md',import.meta.url),'utf8');
  assert.ok(readme.includes('SDNN-only HRV gets the same rule against an SDNN-only baseline under the label `peakfade_sdnn_extension`'));assert.ok(!readme.includes('SDNN-only HRV (Apple)'));
});
