import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { weightTrend, weightFacts, roundSlope, WEIGHT_TREND, kgToUnit } from '../public/lib/logs.js';
import { renderWeight, renderHomeWeight } from '../public/lib/logs-ui.js';
import { WEIGHT_FACTS, renderSources } from '../public/lib/sources.js';
import { shell } from '../public/lib/render.js';
import { followedShell } from '../public/lib/coach-view.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { dateDistance } from '../public/lib/planner.js';
import { ESTIMATE_PRECISION, compactInsight } from '../server/mcp-compact.js';
import { MCP_PAGE_BYTES } from '../server/mcp.js';
import { createApiReader } from '../server/api-reads.js';
import { mutateRecord } from '../server/worker.js';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { assertInsightMapping } from './mcp-compact-fixtures.mjs';
import { seedMonth, MONTH, MONTH_NOW, MONTH_WEIGHTS } from './ai-output-fixtures.mjs';
import { TREND_NOW, TREND_ZONE, HAND_TREND, daysBefore, manual, person, handWeights, seedWeights, seedGarminWeights, textWidth, wordsFit } from './weight-trend-fixtures.mjs';
import { weightTrendFixture, WEIGHT_TREND_VARIANTS, WEIGHT_TREND_NOW, WEIGHT_TREND_DAYS } from '../scripts/weight-trend-fixtures.mjs';

// 155a: Section 11's 7-day average and 28-day trend on Weight, in Facts and sources, REST and MCP.
const sha=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const plain=html=>html.replace(/<[^>]+>/g,'');
const esc=text=>text.replace(/[()]/g,'\\$&');
// Baseline hashes: the frozen baseline's sources.js WEIGHT_FACTS, renderHomeWeight and renderWeight
// on these fixtures (computed offline against inputs/baseline-app).
// One Change result: whether it is gated out, its visible value and its fine line.
function fact(html,title){
  const m=html.match(new RegExp(`<div><dt>${esc(title)}</dt><dd( class="no-value")?>([\\s\\S]*?)</dd>(?:<p class="fine">([^<]*)</p>)?</div>`));
  assert.ok(m,title);return {gated:!!m[1],value:plain(m[2]),line:m[3]??'',html:m[0]};
}
const TITLES=['7-day average','Trend (28 days)'];
const page=(data,now=TREND_NOW)=>renderWeight(data,{now});
// 330a updates the start-dependent facts, labels, dates and their formula text.
// The full fingerprints retain coverage of the rest of these historical fixtures.
const BASELINE=Object.freeze({WEIGHT_FACTS:'43fb812c2d37e871bbf3c8d4bce59705d7057b81470766c20d17633e46e10a98',
  home:{shown:'085599ed89caa39161e7c7e29be42b4eb2d11ec871db87241e0aa1441b07844b',gated:'c7c7d29d8190af45556de10e70b7a2657e9df8b7b04c8904851e6bc5ec3c66f0'},
  outside:{shown:{kg:'0943c1ca44ed485648962cb31a9696fbb4be919feae8a746eafd6c269fda9db1',lb:'0185ecc3c595b48084125f3e03b7be73b4fc5c3af8e532f54bc2a6c6140bbec1'},
    gated:{kg:'4c546b956fe412b96d3ad824bb19455d7a68a02ec0b92f830f96034e6a799b07',lb:'2a9622585b6e3e2afbe4728ceaa68c001a1b2bb3cdf4a39cd694a04c7a1c3919'},
    one:{kg:'1bd2282fecc3bc30b19766289026f4c369722ad532dfbdd82d8915c9ce5a2b7d',lb:'508e295829b8d76d1d34081804f3c607ddff63c33198866e5fbf432e1346cf52'}}});
// Restore only the display separator for historical byte fingerprints.
const oldSpacing=html=>html.replace(/\u00a0(?=kg\b|lb\b)/g,' ');
const outside=html=>html.replace(/<div id="weight-chart"([^>]*)>[\s\S]*?<\/svg><\/div>/,'<div id="weight-chart"$1></div>').replace(/<div class="legend weight-key">[\s\S]*?<\/div>/,'').replace(/(<div id="weight-readout"[^>]*>)[\s\S]*?(<\/div>)/,'$1$2');
// The Change list as [title, visible text, fine line], in DOM (reading) order.
const changeList=html=>[...html.match(/<h2>Change<\/h2><dl class="weight-facts">([\s\S]*?)<\/dl>/)[1].matchAll(/<div><dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>(?:<p class="fine">([^<]*)<\/p>)?<\/div>/g)].map(m=>[m[1],plain(m[2]),m[3]??'']);
const ORDER=['Since start','Percent since start','Average per week','Trend (28 days)','Over the last 4 weeks','7-day average'];

test('7-day average: no value with 3 of the last 7 days, the mean with exactly 4; days outside D-6..D never count',()=>{
  const three=[manual('a',daysBefore(6),81),manual('b',daysBefore(4),80.6),manual('c',daysBefore(2),80.3),manual('old',daysBefore(7),95)];
  const gated=weightTrend(three,TREND_NOW,TREND_ZONE);
  assert.deepEqual([gated.average.count,gated.average.kg,gated.average.from,gated.average.to],[3,null,'2026-11-15','2026-11-21']);
  const facts=weightFacts(three,TREND_NOW,TREND_ZONE);assert.equal('average7d' in facts,false);assert.equal('average7dDays' in facts,false);
  let r=fact(page(person(three)),'7-day average');
  assert.deepEqual([r.gated,r.value,r.line],[true,'Not enough entries','Needs 4 of 7 days (3 so far).']);
  const four=[...three,manual('d',daysBefore(0),80.1)],shown=weightTrend(four,TREND_NOW,TREND_ZONE);
  assert.equal(shown.average.count,4);assert.equal(shown.average.kg,(81+80.6+80.3+80.1)/4);
  assert.deepEqual(shown.average.rows.map(w=>w.id),['a','b','c','d'],'D-7 is outside the window');
  assert.deepEqual([weightFacts(four,TREND_NOW,TREND_ZONE).average7d,weightFacts(four,TREND_NOW,TREND_ZONE).average7dDays],[shown.average.kg,4]);
  r=fact(page(person(four)),'7-day average');
  assert.deepEqual([r.gated,r.value,r.line],[false,'80.5\u00a0kg','Weigh-ins on 4 of the last 7 days']);
  assert.match(r.html,/<a class="weight-result" href="#sources\/weight-average-7d" aria-label="7-day average: 80\.5 kg\. Facts and sources"><span class="weight-value">80\.5<span class="weight-unit">\u00a0kg<\/span><\/span><\/a>/);
  // With no entries at all, the page says Not enough entries without a reason, as Over the last 4 weeks does.
  for(const title of TITLES)assert.deepEqual([fact(page(person([])),title).value,fact(page(person([])),title).line],['Not enough entries',''],title);
  assert.deepEqual(WEIGHT_TREND,{average:{length:7,minimum:4},trend:{length:28,minimum:14}});
});

test('28-day trend: no value with 13 of the last 28 days, the hand-computed slope with exactly 14 (kg and lb)',()=>{
  const weights=handWeights(),trend=weightTrend(weights,TREND_NOW,TREND_ZONE).trend;
  assert.deepEqual([trend.count,trend.from,trend.to],[14,'2026-10-25','2026-11-21']);
  assert.ok(Math.abs(HAND_TREND.kgPerWeek-(-0.376923076923))<1e-9);
  assert.equal(trend.kgPerWeek,HAND_TREND.stored,'Section 11 stores the slope to 3 decimals');
  const facts=weightFacts(weights,TREND_NOW,TREND_ZONE);assert.deepEqual([facts.trend28dPerWeek,facts.trend28dDays],[-0.377,14]);
  let r=fact(page(person(weights)),'Trend (28 days)');
  assert.deepEqual([r.gated,r.value,r.line],[false,'-0.4\u00a0kg/week','Weigh-ins on 14 of the last 28 days']);
  assert.match(r.html,/href="#sources\/weight-trend-28d" aria-label="Trend \(28 days\): -0\.4 kg per week\. Facts and sources"><span class="weight-value">-0\.4<span class="weight-unit">\u00a0kg\/week<\/span><\/span><\/a>/);
  // lb: Peakfade's exact conversion of the stored value; -0.377 kg = -0.8311 lb.
  const lb=person(weights);lb.settings.weight_unit='lb';
  assert.equal(fact(page(lb),'Trend (28 days)').value,'-0.8\u00a0lb/week');assert.ok(Math.abs(kgToUnit(-0.377,'lb')+0.83114)<1e-5);
  // 13 days: no value, never an estimate from fewer days. A weigh-in on D-28 does not count.
  const thirteen=[...weights.slice(1),manual('outside',daysBefore(28),70)],gated=weightTrend(thirteen,TREND_NOW,TREND_ZONE).trend;
  assert.deepEqual([gated.count,gated.kgPerWeek],[13,null]);assert.equal('trend28dPerWeek' in weightFacts(thirteen,TREND_NOW,TREND_ZONE),false);
  r=fact(page(person(thirteen)),'Trend (28 days)');
  assert.deepEqual([r.gated,r.value,r.line],[true,'Not enough entries','Needs 14 of 28 days (13 so far).']);
  // x is days since D-27 across the 25 Oct clock change: whole numbers 0..27.
  const daily=Array.from({length:28},(_,i)=>manual('d'+i,daysBefore(27-i),80-i*0.1));
  const all=weightTrend(daily,TREND_NOW,TREND_ZONE).trend;assert.equal(all.count,28);assert.equal(all.kgPerWeek,-0.7);
  assert.deepEqual(all.rows.map(w=>dateDistance(all.from,w.occurred_at.slice(0,10))),[...Array(28).keys()]);
  // A flat month is a zero trend, shown as 0.0.
  const flat=Array.from({length:14},(_,i)=>manual('f'+i,daysBefore(i),80));
  assert.equal(weightTrend(flat,TREND_NOW,TREND_ZONE).trend.kgPerWeek,0);assert.equal(fact(page(person(flat)),'Trend (28 days)').value,'0.0\u00a0kg/week');
});

test('the 3-decimal rounding follows Python round(): exact binary halves go to the even digit',()=>{
  for(const [value,expected] of [[0.0625,0.062],[-0.0625,-0.062],[0.1875,0.188],[-0.1875,-0.188],[0.3125,0.312],[1.0005,1],[0.0626,0.063],[-343/910,-0.377],[2.5,2.5]])assert.equal(roundSlope(value),expected,String(value));
  // Negative control: toFixed alone rounds the exact half away from zero.
  assert.equal(Number((0.0625).toFixed(3)),0.063);
});

test('several weigh-ins on one day count once, with that day\'s latest weight',()=>{
  const day=daysBefore(1),weights=[manual('morning',day,81,{occurred_at:day+'T05:00:00.000Z'}),manual('noon',day,82,{occurred_at:day+'T11:00:00.000Z'}),manual('evening',day,80,{occurred_at:day+'T19:00:00.000Z'}),
    manual('b',daysBefore(2),81),manual('c',daysBefore(3),81),manual('d',daysBefore(4),81)];
  const t=weightTrend(weights,TREND_NOW,TREND_ZONE).average;
  assert.equal(t.count,4,'days, not entries');assert.equal(t.kg,(81+81+81+80)/4);assert.deepEqual(t.rows.map(w=>w.id),['d','c','b','evening']);
  assert.equal(fact(page(person(weights)),'7-day average').line,'Weigh-ins on 4 of the last 7 days');
  // A date-only entry for a day counts for that day; the latest of the day still decides.
  const withDateOnly=[...weights,{id:'date-only',kg:79,entry_date:daysBefore(5),date_only:1,occurred_at:daysBefore(6)+'T23:00:00.000Z',timezone:TREND_ZONE,entry_timezone:TREND_ZONE,source:'manual',notes:''}];
  assert.equal(weightTrend(withDateOnly,TREND_NOW,TREND_ZONE).average.count,5);
});

test('Garmin and manual on one day: the weight Peakfade selects for that day (Manual counts) and one Garmin line',()=>{
  const garmin=(day,value)=>({id:'garmin-weight-'+day,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'weight',local_date:day,timezone:TREND_ZONE,value,unit:'kg',original_value:value,original_unit:'kg',hrv_type:null,observed_at:day+'T05:30:00.000Z'});
  const manualDay=daysBefore(1);
  const data=withEffectiveWeights(person([manual('m-early',manualDay,90,{occurred_at:manualDay+'T05:00:00.000Z'}),manual('m-late',manualDay,82)],
    {api_enabled:true,garmin_enabled:true,daily_metric_values:[0,1,2,3].map(n=>garmin(daysBefore(n),85))}));
  const t=weightTrend(data.weights,TREND_NOW,TREND_ZONE).average;
  assert.deepEqual(t.rows.map(w=>[w.id,w.kg]),[['garmin-weight-2026-11-18',85],['garmin-weight-2026-11-19',85],['m-late',82],['garmin-weight-2026-11-21',85]]);
  assert.equal(t.kg,(85+85+82+85)/4);
  const html=renderWeight(data,{now:TREND_NOW});assert.equal(fact(html,'7-day average').value,'84.3\u00a0kg');
  assert.equal((html.match(/class="source-attribution">Includes data from Garmin</g)??[]).length,1,'the existing one line under the title');
  assert.doesNotMatch(fact(html,'7-day average').html+fact(html,'Trend (28 days)').html,/Garmin/,'no label of its own');
});

test('local calendar days in the Settings time zone, D = today there',()=>{
  const now=Date.parse('2026-11-20T23:30:00Z');// 21 Nov 00:30 in Copenhagen, 20 Nov in UTC
  const weights=[manual('cph-14-early',null,81,{occurred_at:'2026-11-13T23:30:00.000Z'}),manual('both-14',null,81,{occurred_at:'2026-11-14T12:00:00.000Z'}),
    manual('16',null,80.8,{occurred_at:'2026-11-16T12:00:00.000Z'}),manual('18',null,80.6,{occurred_at:'2026-11-18T12:00:00.000Z'}),manual('cph-21',null,80.2,{occurred_at:'2026-11-20T23:15:00.000Z'})];
  const utc=weightTrend(weights,now,'UTC').average,cph=weightTrend(weights,now,TREND_ZONE).average;
  assert.deepEqual([utc.from,utc.to,utc.count,utc.rows.map(w=>w.id)],['2026-11-14','2026-11-20',4,['both-14','16','18','cph-21']]);
  assert.deepEqual([cph.from,cph.to,cph.count,cph.kg],['2026-11-15','2026-11-21',3,null]);
  // The page uses the Settings zone: 3 days in Copenhagen; in New York (18:30 on 20 Nov) the 13 Nov 23:30 UTC entry is on the 13th, the 20 Nov 23:15 UTC one on the 20th.
  assert.equal(fact(page(person(weights),now),'7-day average').line,'Needs 4 of 7 days (3 so far).');
  for(const zone of ['UTC','America/New_York']){const data=person(weights);data.settings.timezone=zone;assert.equal(fact(page(data,now),'7-day average').line,'Weigh-ins on 4 of the last 7 days',zone);}
  assert.deepEqual(weightTrend(weights,now,'America/New_York').average.rows.map(w=>w.id),['both-14','16','18','cph-21']);
});

test('330a fingerprints: Facts and sources, the Overview weight line and the Weight page outside the chart, legend and readout',()=>{
  assert.equal(sha(WEIGHT_FACTS),BASELINE.WEIGHT_FACTS,'all nine entries, texts and "Checked 21 Nov 2026"');
  for(const state of ['shown','gated','one']){
    if(BASELINE.home[state])assert.equal(sha(oldSpacing(renderHomeWeight(weightTrendFixture(state),{now:WEIGHT_TREND_NOW}))),BASELINE.home[state],'Overview '+state);
    for(const unit of ['kg','lb']){
      const data=weightTrendFixture(state);data.settings.weight_unit=unit;
      // The Change list (follow-up 2 order and markup), latest weight, BMI, Goal and Entries are byte-identical.
      assert.equal(sha(oldSpacing(outside(renderWeight(data,{now:WEIGHT_TREND_NOW})))),BASELINE.outside[state][unit],`${state} ${unit}`);
    }
  }
  // Negative control: changing an existing fact text would be caught.
  assert.notEqual(sha({...WEIGHT_FACTS,'weight-weekly':{...WEIGHT_FACTS['weight-weekly'],text:WEIGHT_FACTS['weight-weekly'].text+' '}}),BASELINE.WEIGHT_FACTS);
});

test('162a and 165a: shorter gated lines; two columns read row by row, the same items as before',()=>{
  // Before (155a): Since start, Over the last 4 weeks, Percent, Average per week, 7-day average, Trend (28 days),
  // with "kg / week" and "Needs 4 of the last 7 days (2 so far)."
  const expected={
    shown:{kg:[['Since start','-1.6\u00a0kg','From 31 Oct 2026 to 21 Nov 2026'],['Percent since start','-1.9%','From 31 Oct 2026 to 21 Nov 2026'],['Average per week','-0.5\u00a0kg/week','From 31 Oct 2026 to 21 Nov 2026'],
      ['Trend (28 days)','-0.4\u00a0kg/week','Weigh-ins on 20 of the last 28 days'],['Over the last 4 weeks','-2.0\u00a0kg','From 20 Oct to 21 Nov'],['7-day average','82.9\u00a0kg','Weigh-ins on 5 of the last 7 days']]},
    gated:{kg:[['Since start','-1.6\u00a0kg','From 31 Oct 2026 to 21 Nov 2026'],['Percent since start','-1.9%','From 31 Oct 2026 to 21 Nov 2026'],['Average per week','-0.5\u00a0kg/week','From 31 Oct 2026 to 21 Nov 2026'],
      ['Trend (28 days)','Not enough entries','Needs 14 of 28 days (9 so far).'],['Over the last 4 weeks','-2.5\u00a0kg','From 20 Oct to 21 Nov'],['7-day average','Not enough entries','Needs 4 of 7 days (2 so far).']]}};
  for(const state of ['shown','gated'])assert.deepEqual(changeList(renderWeight(weightTrendFixture(state),{now:WEIGHT_TREND_NOW})),expected[state].kg,state);
  // Goal stays last when there is no height; the BMI list keeps its order.
  const noHeight=weightTrendFixture('shown');noHeight.settings.height_cm=null;noHeight.settings.goal_weight_kg=80;
  const html=renderWeight(noHeight,{now:WEIGHT_TREND_NOW}),dl=html.match(/<h2>Change<\/h2><dl class="weight-facts">([\s\S]*?)<\/dl>/)[1];
  assert.deepEqual([...dl.matchAll(/<dt>([^<]+)<\/dt>/g)].map(m=>m[1]),[...ORDER,'Goal']);
  const bmi=renderWeight(weightTrendFixture('shown'),{now:WEIGHT_TREND_NOW}).match(/<dl class="weight-facts weight-bmi">([\s\S]*?)<\/dl>/)[1];
  assert.deepEqual([...bmi.matchAll(/<dt>([^<]+)<\/dt>/g)].map(m=>m[1]),['Current BMI','Start BMI','BMI change','Goal']);
  // Coverage lines and the no-entries case are unchanged; the old wording is gone.
  for(const title of TITLES)assert.equal(fact(page(person([])),title).line,'',title);
  assert.doesNotMatch(html+renderWeight(weightTrendFixture('gated'),{now:WEIGHT_TREND_NOW}),/of the last \d+ days \(/);
});

test('166a: a number with a smaller unit that never splits, inside the whole link; natural accessible names',()=>{
  const values=unit=>{const d=weightTrendFixture('shown');d.settings.weight_unit=unit;d.settings.goal_weight_kg=80;return renderWeight(d,{now:WEIGHT_TREND_NOW});};
  const link=(html,key)=>[...html.matchAll(new RegExp(`<a class="weight-result" href="#sources/${key}" aria-label="([^"]+)">([\\s\\S]*?)</a>`,'g'))].map(m=>({label:m[1],inner:m[2]}));
  const span=(number,unit)=>`<span class="weight-value">${number}<span class="weight-unit">\u00a0${unit}</span></span>`;
  for(const [unit,expected] of [['kg',{'weight-since-first':['-1.6','kg','Since start: -1.6 kg'],'weight-four-weeks':['-2.0','kg','Over the last 4 weeks: -2.0 kg'],'weight-weekly':['-0.5','kg/week','Average per week: -0.5 kg per week'],
      'weight-average-7d':['82.9','kg','7-day average: 82.9 kg'],'weight-trend-28d':['-0.4','kg/week','Trend (28 days): -0.4 kg per week'],'weight-goal':['80.0','kg','Goal weight: 80.0 kg']}],
    ['lb',{'weight-since-first':['-3.5','lb','Since start: -3.5 lb'],'weight-weekly':['-1.2','lb/week','Average per week: -1.2 lb per week'],'weight-trend-28d':['-0.8','lb/week','Trend (28 days): -0.8 lb per week'],'weight-goal':['176.4','lb','Goal weight: 176.4 lb']}]]){
    const html=values(unit);
    for(const [key,[number,valueUnit,label]] of Object.entries(expected)){
      const [first]=link(html,key);assert.equal(first.inner,span(number,valueUnit),`${unit} ${key}`);assert.equal(first.label,label+'. Facts and sources',`${unit} ${key}`);
    }
    // Percent keeps "%" attached; BMI values have no unit; the small "to go" line is unchanged text.
    assert.match(link(html,'weight-percent')[0].inner,/^-1\.9%$/);for(const {inner} of link(html,'weight-bmi'))assert.match(inner,/^[+-]?\d+\.\d$/);
    assert.match(link(html,'weight-goal')[1].inner,/^\d+\.\d\u00a0(?:kg|lb) to go$|^Goal reached$/);
    assert.doesNotMatch(html,/ \/ week|kg \/|lb \//,'no spaced slash anywhere');
  }
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.ok(css.includes('.weight-value{white-space:nowrap}.weight-facts .weight-unit{font-size:14px}'));
  // Inline, not inline-block: the link underline is drawn under the unit too.
  assert.doesNotMatch(css,/\.weight-(?:value|unit)[^{]*\{[^}]*display:/);
  assert.match(css,/\.amount span\{font-size:21px;font-weight:400;letter-spacing:0\}/,'Overview\'s "1.18 mg" unit style, unchanged');
});

test('Facts and sources: formula, minimum, Section 11 and not a prediction; functional words only',()=>{
  const average=WEIGHT_FACTS['weight-average-7d'],trend=WEIGHT_FACTS['weight-trend-28d'];
  assert.equal(average.title,'7-day average');assert.equal(trend.title,'Trend (28 days)');
  for(const [entry,phrases] of [[average,['Mean of one weight per day over today and the 6 days before it','At least 4 of those 7 days need a weigh-in','rounded to 0.1']],
    [trend,['Ordinary least-squares slope of the day weights against the day number over today and the 27 days before it','multiplied by 7 to give kg per week','At least 14 of those 28 days need a weigh-in','Stored to 3 decimals in kg per week and shown to 1 decimal']]]){
    for(const phrase of [...phrases,"This follows Section 11's body weight rules.",'It describes the trend, not a prediction.','with fewer there is no value'])assert.ok(entry.text.includes(phrase),phrase);
    assert.equal(entry.checked,'Checked 21 Nov 2026');assert.ok(!entry.text.includes(String.fromCharCode(0x2014)));
  }
  // Tone (Section 11 weight rule): describe, no praise, warnings or moral framing.
  const TONE=/\b(great|well done|good job|congrat\w*|nice|keep it up|on track|warning|careful|too (?:fast|slow|much|little)|healthy|unhealthy|bad|should|must|alert|risk|success\w*|progress|goal pace)\b/i;
  const texts=[average.text,trend.text,...TITLES,'Weigh-ins on 5 of the last 7 days','Needs 4 of 7 days (2 so far).','Needs 14 of 28 days (9 so far).'];
  for(const text of texts)assert.doesNotMatch(text,TONE,text);
  assert.match('Great progress, keep it up',TONE,'negative control');
  const html=renderSources(person([]));
  for(const key of ['weight-average-7d','weight-trend-28d'])assert.match(html,new RegExp(`<div id="source-${key}" tabindex="-1"><article class="source-fact"><h3>[^<]+</h3><p>[^<]+</p><p class="fine">Checked 21 Nov 2026</p></article></div>`),key);
});

test('coach view: watch and planning coaches see the same 7-day average and trend as the owner, gated or shown',()=>{
  const change=html=>html.match(/<h2>Change<\/h2><dl class="weight-facts">[\s\S]*?<\/dl>/)[0];
  for(const state of ['shown','gated']){
    const owner=change(renderWeight(weightTrendFixture(state),{now:WEIGHT_TREND_NOW}));
    for(const title of TITLES)assert.ok(fact(owner,title),title);
    for(const role of ['watch','planning']){
      const data=weightTrendFixture(state);data.view_context={id:'coach:synthetic-trend',role,shared_name:'Alex',picker_code:'K4P8',link_version:1,subject_revision:0};
      const html=followedShell(shell(renderWeight(data,{now:WEIGHT_TREND_NOW}),'weight'),data.view_context,[]);
      assert.equal(change(html),owner,`${state} ${role}`);
      assert.match(renderSources(data),/id="source-weight-trend-28d"/,role);
    }
  }
});

test('REST and MCP: both values with their days next to the weight facts, absent below the minimum; Garmin derivation',async t=>{
  const f=await mcpFixture(t,{garminEnabled:true});seedMonth(f.db);f.set(MONTH_NOW);const c=await f.connect(),k=await f.key();
  const kg=day=>Math.round((92.4-MONTH_WEIGHTS.indexOf(day)*0.3)*10)/10;
  // REST as deployed with Garmin on (the shared fixture reader has it off).
  // dose-enable-1: with the combination switch as the MCP fixture has it (off), so REST and MCP records compare one to one.
  const reader=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,garminEnabled:true,combinationEnabled:false});
  const period=async(from=MONTH.from,to=MONTH.to,key=k.key,subject='self')=>{const r=await reader(new Request(`https://api.peakfade.com/v1/subjects/${subject}/period?from=${from}&to=${to}`,{headers:{Authorization:'Bearer '+key}}),f.env);assert.equal(r.status,200);return r.json();};
  const daily=async()=>(await f.tool(c.access_token,'get_daily_insight',{})).body.result.structuredContent.data;
  const weightOf=(body,day)=>body.data.days.find(d=>d.day===day).weight;
  // 19 Nov: 6 of the last 7 days (13-18 Nov); 10 of the last 28 days.
  const expected=['2026-11-13','2026-11-14','2026-11-15','2026-11-16','2026-11-17','2026-11-18'].map(kg).reduce((s,v)=>s+v,0)/6;
  let rest=await period(),w=weightOf(rest,'2026-11-19');
  assert.ok(Math.abs(w.average7d-90.45)<1e-9);assert.equal(w.average7d,expected);assert.equal(w.average7dDays,6);
  for(const key of ['trend28dPerWeek','trend28dDays'])assert.equal(key in w,false,key);
  assert.equal('average7d' in weightOf(rest,'2026-11-05'),false,'5 Nov: one weigh-in in its 7 days');
  const snapshot=(await f.call('/v1/subjects/self/snapshot',k.key)).body.data;assert.equal(snapshot.weight.average7d,expected);assert.equal(snapshot.days.at(-1).weight.average7dDays,6);
  let mcp=await daily();
  assert.equal(mcp.weight_facts.average_7d_kg,Number(expected.toFixed(1)));assert.equal(mcp.weight_facts.average_7d_days,6);
  for(const key of Object.keys(mcp.weight_facts))assert.doesNotMatch(key,/^trend_28d/,key);
  assert.equal(mcp.display_precision.weight_average,1);assert.deepEqual(ESTIMATE_PRECISION,{...ESTIMATE_PRECISION,weight_average:1});
  // 13 days: still no trend. 14 days: the trend and its days.
  seedWeights(f.db,['2026-10-23','2026-10-25','2026-10-27'],{kg:()=>93.1});
  assert.equal('trend28dPerWeek' in weightOf(await period(),'2026-11-19'),false,'13 days');
  assert.equal(Object.keys((await daily()).weight_facts).some(key=>key.startsWith('trend_28d')),false,'13 days (MCP)');
  seedWeights(f.db,['2026-10-29'],{kg:()=>92.8});
  rest=await period();w=weightOf(rest,'2026-11-19');
  const points=[['2026-10-23',93.1],['2026-10-25',93.1],['2026-10-27',93.1],['2026-10-29',92.8],...MONTH_WEIGHTS.map(day=>[day,kg(day)])].map(([day,y])=>[dateDistance('2026-10-23',day),y]);
  const n=points.length,sx=points.reduce((s,[x])=>s+x,0),sy=points.reduce((s,[,y])=>s+y,0),sxy=points.reduce((s,[x,y])=>s+x*y,0),sxx=points.reduce((s,[x])=>s+x*x,0);
  const slope=Number(((n*sxy-sx*sy)/(n*sxx-sx*sx)*7).toFixed(3));
  assert.equal(n,14);assert.equal(w.trend28dPerWeek,slope);assert.equal(w.trend28dDays,14);assert.equal(w.average7dDays,6);
  assert.equal(w.derived_from_garmin,undefined,'manual weights only');
  mcp=await daily();assert.equal(mcp.weight_facts.trend_28d_per_week_kg,Number(slope.toFixed(1)));assert.equal(mcp.weight_facts.trend_28d_days,14);
  // Next to the existing facts, in factRows order.
  const keys=Object.keys(mcp.weight_facts);assert.ok(keys.indexOf('per_week_kg')<keys.indexOf('average_7d_kg')&&keys.indexOf('average_7d_days')<keys.indexOf('trend_28d_per_week_kg'),keys.join());
  assert.equal(keys.indexOf('average_7d_kg')+1,keys.indexOf('average_7d_days'));assert.equal(keys.indexOf('trend_28d_per_week_kg')+1,keys.indexOf('trend_28d_days'));
  // REST and every MCP page agree (shared mapping check), within the page budget.
  // With write rights records keep their ids, so rows map one to one (two doses here have the same amount).
  const writer=await f.connect({bits:['can_read','can_write','can_delete']}),pages=await allPages(f,writer.access_token,'get_period_insight',MONTH);assertInsightMapping([await period()],pages);
  for(const p of pages)assert.ok(Buffer.byteLength(JSON.stringify(p.data))<=MCP_PAGE_BYTES);
  // Coach context: the same values within its existing rights.
  const link=f.link(),coach=await f.key('coach',{people:['coach:'+link]}),shared=await period(MONTH.from,MONTH.to,coach.key,encodeURIComponent('coach:'+link));
  for(const day of ['2026-11-14','2026-11-19'])for(const key of ['average7d','average7dDays','trend28dPerWeek','trend28dDays'])assert.equal(weightOf(shared,day)[key],weightOf(rest,day)[key],day+' '+key);
  // lb: the person's unit suffix, never both.
  f.db.sqlite.prepare("UPDATE settings SET weight_unit='lb' WHERE user_id='owner'").run();mcp=await daily();
  assert.equal(mcp.weight_facts.trend_28d_per_week_lb,Number((slope/0.45359237).toFixed(1)));assert.equal(mcp.weight_facts.average_7d_lb,Number((expected/0.45359237).toFixed(1)));
  assert.equal(mcp.weight_facts.average_7d_kg,undefined);assert.equal(mcp.weight_facts.trend_28d_per_week_kg,undefined);
  f.db.sqlite.prepare("UPDATE settings SET weight_unit='kg' WHERE user_id='owner'").run();
  // Garmin: a Garmin day weight inside a shown window makes the value derived from Garmin.
  f.db.sqlite.prepare('UPDATE api_grants SET share_garmin=1').run();seedGarminWeights(f.db,['2026-11-09'],{kg:()=>91.9,at:MONTH_NOW});
  rest=await period();
  w=weightOf(rest,'2026-11-14');assert.equal(w.average7dDays,6,'9-14 Nov with the Garmin day');assert.deepEqual([w.derived_from_garmin,w.attribution],[true,'Insights derived in part from Garmin device-sourced data']);
  assert.equal(['first','last','anchor'].some(key=>w[key]?.source_id==='garmin'),false,'only the window row is from Garmin');
  w=weightOf(rest,'2026-11-19');assert.equal(w.trend28dDays,15);assert.equal(w.derived_from_garmin,true,'the trend window holds the Garmin day');
  assert.equal(weightOf(rest,'2026-11-08').derived_from_garmin,undefined,'the Garmin day is after 8 Nov');
  mcp=await daily();assert.deepEqual([mcp.weight_facts.trend_28d_days,mcp.weight_facts.derived_from_garmin],[15,true]);
});

test('no break inside a value or a word at 360 and 390 px, at 100% and 130% text size',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.ok(/@media\(max-width:760px\)\{[^\n]*main\{padding:22px 20px 18px\}/.test(css),'phones: 20 px side padding');
  assert.ok(css.includes('.weight-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin:0 0 20px}'));
  assert.ok(css.includes('@media(max-width:300px){.weight-facts{column-gap:12px}}'),'below 300 px (larger text on a phone) a 12 px gap');
  assert.ok(css.includes('.weight-facts dd{font-size:25px;margin:4px 0}')&&css.includes('.weight-facts dt{font-size:14px;color:var(--text)}')&&css.includes('.fine{font-size:14px;line-height:1.6}'));
  assert.ok(css.includes('.weight-value{white-space:nowrap}.weight-facts .weight-unit{font-size:14px}'),'value and unit are one unbreakable unit');
  assert.ok(css.includes('.weight-facts>div{min-width:0;overflow-wrap:anywhere}'),'a word breaks only when it cannot fit its column');
  assert.doesNotMatch(css,/\.weight-facts[^{]*\{[^}]*(?:word-break:break-all|hyphens:auto)/);
  // Text size s: a phone of V px lays the page out at V / s CSS px (as root zoom does). Two columns, 20 px padding.
  const column=(viewport,scale,gap=viewport/scale<=300?12:20)=>(viewport/scale-40-gap)/2;
  // The glyph-width model now lives in weight-trend-fixtures.mjs (shared with weight-chart.test.mjs).
  const width=textWidth,words=wordsFit;
  const value=(number,unit)=>width(number,25)+width(' '+unit,14);
  // Negative controls: the 155a style "-0.5 kg / week" in one size is wider than a 390 px column at 130%
  // (it broke after the slash); without the 12 px gap "-0.4 kg/week" would not fit at 360 px and 130%;
  // and a longer weekly value such as "-11.0 lb/week" does not fit there either (a stated limit).
  assert.ok(width('-0.5 kg / week',25)>column(390,1.3),'the old style wraps at 130%');
  assert.ok(value('-0.4','kg/week')>column(360,1.3,20),'the gap rule is needed');
  assert.ok(value('-11.0','lb/week')>column(360,1.3)&&value('-11.0','lb/week')<=column(390,1.3),'limit at 360 px and 130%');
  assert.equal(words('Weigh-ins-on-five-of-the-last-seven',14,150),false,'one long word would break');
  for(const viewport of [360,390])for(const scale of [1,1.3]){
    const space=column(viewport,scale);
    for(const state of ['shown','gated'])for(const unit of ['kg','lb']){
      const data=weightTrendFixture(state);data.settings.weight_unit=unit;const html=renderWeight(data,{now:WEIGHT_TREND_NOW});
      const items=[...html.matchAll(/<div(?: class="weight-goal")?><dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>(?:<p class="fine">([\s\S]*?)<\/p>)?<\/div>/g)];
      assert.ok(items.length>=10,`${state} ${unit}: Change, BMI and Goal`);
      for(const [,title,dd,line=''] of items){
        const label=`${viewport} px ${Math.round(scale*100)}% ${state} ${unit} ${title}`,parts=dd.match(/<span class="weight-value">([^<]+)<span class="weight-unit">\u00a0([^<]+)<\/span><\/span>/);
        if(parts)assert.ok(value(parts[1],parts[2])<=space,`${label}: ${parts[1]} ${parts[2]} is ${value(parts[1],parts[2]).toFixed(1)} of ${space.toFixed(1)} px`);
        else assert.ok(words(plain(dd),25,space),`${label}: ${plain(dd)}`);
        assert.ok(words(title,14,space)&&words(plain(line),14,space),`${label}: title and line words`);
      }
    }
    // Facts and sources: 14 px text across the page width.
    for(const key of ['weight-average-7d','weight-trend-28d'])assert.ok(words(WEIGHT_FACTS[key].text,14,viewport/scale-40),key);
  }
});

test('previews: Weight shown, gated and with one weigh-in at 360, 390 and 1440 px, at 130% at 360 and 390 px, and Overview at 130%',()=>{
  const names=(prefix,widths)=>['shown','gated','one'].flatMap(s=>widths.flatMap(w=>['light','dark'].map(theme=>`weight-trend-${s}-${prefix}${w}-${theme}`)));
  const themes=name=>['light','dark'].map(theme=>`${name}-${theme}`);
  // 175a adds Overview at 130% at 390 px; 174a adds Wellness with the gated weights at 390 and 1440 px and at 130% at 360 px.
  // 184a adds Overview at 130% at 364 px and Wellness (check-in buttons) at 130% at 360, 364 and 390 px.
  assert.deepEqual(WEIGHT_TREND_VARIANTS.map(v=>v.name),[...names('',[360,390,1440]),...names('text130-',[360,390]),...themes('overview-text130-360'),...themes('overview-text130-390'),
    ...themes('wellness-weight-gated-390'),...themes('wellness-weight-gated-1440'),...themes('wellness-weight-gated-text130-360'),
    ...themes('overview-text130-364'),...themes('wellness-checkin-text130-360'),...themes('wellness-checkin-text130-364'),...themes('wellness-checkin-text130-390')]);
  assert.deepEqual(WEIGHT_TREND_VARIANTS.map(v=>v.scale),[...Array(18).fill(1),...Array(16).fill(1.3),...Array(4).fill(1),1.3,1.3,...Array(8).fill(1.3)]);
  assert.deepEqual(WEIGHT_TREND_VARIANTS.filter(v=>v.page==='wellness').map(v=>v.state),[...Array(6).fill('gated'),...Array(6).fill('shown')]);
  assert.deepEqual([WEIGHT_TREND_DAYS.shown.length,WEIGHT_TREND_DAYS.shown.filter(n=>n<7).length,WEIGHT_TREND_DAYS.gated.length,WEIGHT_TREND_DAYS.gated.filter(n=>n<7).length],[20,5,9,2]);
  for(const {name,state,width,theme,scale,page} of WEIGHT_TREND_VARIANTS){
    const file=new URL(`../../preview/${name}.html`,import.meta.url);assert.ok(existsSync(file),name);
    const html=readFileSync(file,'utf8');
    // At 130% the frame is laid out at width / 1.3 CSS px and zoomed 1.3, so it still shows width px; the caption says so.
    const frame=scale===1?`style="--preview-width:${width}px">`:`style="--preview-width:${Number((width/scale).toFixed(2))}px;zoom:1.3">`;
    assert.ok(html.includes(frame),name);assert.equal(html.includes('130% text size (zoom 1.3)'),scale!==1,name);
    assert.ok(html.includes(`data-theme="${theme}"`)&&html.includes(`· ${width} px`)&&html.includes('21 Nov 2026'),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    // 172a: the main navigation may wrap below 300 px; every page carries the rule at 130%.
    if(scale!==1)assert.match(html,/@container preview \(max-width:300px\)\{\s*\.sidebar nav\{flex-wrap:wrap;gap:0 12px\}\s*\}/,name+': the nav rule');
    if(page==='home'){assert.match(html,/<h1[^>]*>Overview<\/h1>/,name);assert.match(html,/<nav aria-label="Main navigation">/,name);continue;}
    // 174a: on Wellness the Change list is the embedded Weight section's, with the 173a no-value rule.
    if(page==='wellness'){
      assert.match(html,/<h1[^>]*>Wellness<\/h1>/,name);assert.match(html,/<section class="page-weight wellness-weight" id="wellness-weight" aria-label="Weight"><header class="page-heading"><h2>Weight<\/h2><\/header><section class="panel"><div class="weight-summary"><div class="weight-results"><h2>Change<\/h2><dl class="weight-facts">/,name);
      assert.ok(html.includes('.page-weight .weight-facts dd.no-value{font-size:15px;line-height:1.5;padding-top:4px}'),name+': the 173a rule');
    }
    assert.deepEqual(changeList(html).map(([title])=>title),ORDER,name);
    const average=fact(html,'7-day average'),trend=fact(html,'Trend (28 days)');
    if(state==='shown'){
      assert.deepEqual([average.gated,average.line,trend.gated,trend.line],[false,'Weigh-ins on 5 of the last 7 days',false,'Weigh-ins on 20 of the last 28 days'],name);
      assert.match(average.value,/^\d+\.\d\u00a0kg$/);assert.match(trend.value,/^[+-]?\d+\.\d\u00a0kg\/week$/);assert.match(trend.html,/<span class="weight-unit">\u00a0kg\/week<\/span>/);
    }else{
      const count=state==='one'?[1,1]:[2,9];
      assert.deepEqual([average.value,average.line,trend.value,trend.line],['Not enough entries',`Needs 4 of 7 days (${count[0]} so far).`,'Not enough entries',`Needs 14 of 28 days (${count[1]} so far).`],name);
    }
    assert.match(html,/\.weight-value\{white-space:nowrap\}/,name+': its CSS');
    // The frame is under 300 px at 130%, so the narrower gap applies there.
    if(scale!==1)assert.match(html,/@container preview \(max-width:300px\)\{\s*\.weight-facts\{column-gap:12px\}\s*\}/,name+': the gap rule');
    // 167a: the chart, its legend and the readout as the fixture's state shows them.
    assert.equal(/<path class="weight-average"/.test(html),state==='shown',name+': the average line');
    assert.equal(html.includes('>7-day average</span>'),state==='shown',name+': legend line entry');assert.match(html,/>Weigh-ins<\/span><\/div>/,name+': legend dot entry');
  }
});

test('164a: the REST snapshot weight carries derived_from_garmin under the days[].weight rule; MCP does not read it',async t=>{
  const f=await mcpFixture(t,{garminEnabled:true});seedMonth(f.db);seedWeights(f.db,['2026-10-23','2026-10-25','2026-10-27','2026-10-29'],{kg:()=>93});f.set(MONTH_NOW);
  const c=await f.connect(),k=await f.key(),reader=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,garminEnabled:true});
  const snapshot=async()=>{const r=await reader(new Request('https://api.peakfade.com/v1/subjects/self/snapshot',{headers:{Authorization:'Bearer '+k.key}}),f.env);assert.equal(r.status,200);return (await r.json()).data;};
  const daily=async()=>(await f.tool(c.access_token,'get_daily_insight',{})).body.result.structuredContent.data;
  // Manual weights only: no flag, and the snapshot weight equals today's days[] weight.
  let s=await snapshot();const plainKeys=Object.keys(s.weight);
  assert.deepEqual([s.weight.average7dDays,s.weight.trend28dDays],[6,14]);
  for(const key of ['derived_from_garmin','attribution'])assert.equal(key in s.weight,false,key);
  assert.deepEqual(s.weight,s.days.at(-1).weight);
  f.db.sqlite.prepare('UPDATE api_grants SET share_garmin=1').run();
  // Nearby valid case: a Garmin value on a day with a Manual weight is not the day's weight, so no flag.
  seedGarminWeights(f.db,['2026-11-13'],{kg:()=>91.0,at:MONTH_NOW});
  s=await snapshot();assert.equal(s.weight.derived_from_garmin,undefined,'Manual counts on 13 Nov');assert.deepEqual(Object.keys(s.weight),plainKeys);
  // A Garmin day weight inside the shown 28-day window (9 Nov), while first, last and anchor are Manual.
  seedGarminWeights(f.db,['2026-11-09'],{kg:()=>91.9,at:MONTH_NOW});
  s=await snapshot();
  assert.deepEqual([s.weight.derived_from_garmin,s.weight.attribution,s.weight.trend28dDays],[true,'Insights derived in part from Garmin device-sourced data',15]);
  assert.equal(['first','last','anchor'].some(key=>s.weight[key]?.source_id==='garmin'),false,'only a window row is from Garmin');
  assert.deepEqual(Object.keys(s.weight),[...plainKeys,'derived_from_garmin','attribution'],'only the two keys are added');
  assert.deepEqual(s.weight,s.days.at(-1).weight,'the same rule and values as days[].weight');
  // MCP: weight_facts come from the last day's weight, as before; the snapshot's top-level weight is never read.
  const mcp=await daily();assert.deepEqual([mcp.weight_facts.derived_from_garmin,mcp.weight_facts.trend_28d_days],[true,15]);assert.equal('weight' in mcp,false);
  const source=readFileSync(new URL('../server/mcp-compact.js',import.meta.url),'utf8');assert.doesNotMatch(source,/data\.weight\b(?!_)/);
  const sample={range:{timezone:'UTC'},settings:{weight_unit:'kg'},days:[{day:'2026-11-19',weight:{days:3,sinceFirst:-1}}]};
  assert.deepEqual(compactInsight({...sample,weight:{derived_from_garmin:true,attribution:'x',average7d:80}}),compactInsight(sample),'a top-level weight changes nothing in MCP');
});
