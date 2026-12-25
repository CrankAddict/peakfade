import { before498a,beforeChartTools } from './mcp-chart-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { populateDense } from '../scripts/api-benchmark-support.mjs';
import { seedDailyHistory } from './api-import-round2-fixtures.mjs';
import { MCP_INSTRUCTIONS,MCP_READINESS_INSTRUCTIONS,MCP_DATA_INSTRUCTIONS,GARMIN_INSTRUCTIONS,MCP_PAGE_BYTES } from '../server/mcp.js';
import { MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_VALIDATION_TOOLS,SIGNAL_NOTE,BODY_STATUS_NOTE } from '../server/mcp-tools.js';
import { compactInsight,insightPage,compactCounts,ESTIMATE_MEANING,ESTIMATE_TERMS,CHART_GUIDE,SIGNAL_METADATA_COMPACT,ESTIMATE_PRECISION } from '../server/mcp-compact.js';
import { dayBoundary,nextDate } from '../server/api-days.js';
import { seedMonth,MONTH,MONTH_NOW,MONTH_DOSES,MONTH_WEIGHTS,MONTH_CHECK_INS } from './ai-output-fixtures.mjs';

const sha=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const rights=['can_read','can_write','can_delete'];
const NEW_TEXTS=[MCP_DATA_INSTRUCTIONS,ESTIMATE_MEANING,CHART_GUIDE,...Object.values(ESTIMATE_TERMS)];
// Baseline (garmin-1 live) hashes: these texts and schemas must not change.
// 140a re-sealed the three schema hashes: save_record has main_source instead of metric_preference,
// and its description gains "main_source: one source for all measurements, counted after Manual values."
const UNCHANGED={MCP_INSTRUCTIONS:'bd3b7689f8af7336b0a48170277e8f4b2bac5c59a24a0a950dbbbeb71dd10f85',GARMIN_INSTRUCTIONS:'4bbdec3c6ad93c3214bc06f2f94039b1d9a3b4d29ec680d951d684778d348a07',
  SIGNAL_NOTE:'c6005d9cdd5e13ff499c211fb2d95bf9808889e1b2aa8fbf832aa2441cc77702',SIGNAL_METADATA_COMPACT:'275660f1e15092b762a974a91bd1917cbc4999acd6cdbee4c054ff07a10e7902',
  ESTIMATE_PRECISION:'e150d5478faa6e90c99cdadf2e8fda68417ca8c4e409c63535d14766f5bf6aa0',MCP_VALIDATION_TOOLS:'ba1173b08ebdb1dac69c60b8ef0a1c9a7563385bbfb05686307cd5d0940c26dc',
  MCP_TOOLS_reverted:'b81873d879b533f96ffbdc47d54c9755f1c2f76285f431c0968cd8e0221a33e0',MCP_TOOLS_GARMIN_reverted:'e47d9763f3943f426ceb92c1d8bfe046d8006d170bc6b804f244226afd5aaa64'};
// Body status 1 changes only the two insight notes; restore them exactly before hashing.
const OLD_SHORT="Signals: Section 11 wellness rules; amber is caution, not a plan override; own feel counts; dose_context changes nothing; SDNN rule is a Peakfade extension, not comparable with rMSSD; unavailable is not normal.";
const BODY_STATUS_NOTE_SHORT=" body_status = Section 11 readiness_decision (good/watch/strain); modification is training-only, never doses/timing/treatment.";
const PERIOD_SIGNAL_NOTE_SHORT="Signals: Section 11 wellness rules; notes and body_status as get_daily_insight.";
const withoutBodyStatus=text=>text.replace(BODY_STATUS_NOTE_SHORT,'').replace(PERIOD_SIGNAL_NOTE_SHORT,OLD_SHORT).replace(' '+BODY_STATUS_NOTE,'');
const revert=list=>beforeChartTools(before498a(list)).map(t=>({...t,description:withoutBodyStatus(t.description).replace('Daily records/estimates (medication level; level_now)/wellness signals.','Daily records/app estimates/wellness signals.')
  .replace('Period records/estimates (medication level per day)/wellness signals.','Period records/app estimates/wellness signals.')}));
// Independent count of what a compact page returns; a continued first day repeats its day-level values.
function countPage(page){
  const days=page.data.days,out={days:0,doses:0,occurrences:0,check_ins:0,side_effects:0,weights:0,weight_days:0,estimate_days:0};
  days.forEach((day,i)=>{
    for(const key of ['doses','check_ins','side_effects'])out[key]+=day[key]?.length??0;out.weights+=day.weights?.length??0;
    if(day.continued&&i===0)return;
    out.days++;out.occurrences+=day.occurrences?.length??0;
    if((day.metrics??[]).some(r=>r.weight_kg!==undefined||r.alternative_weight_kg!==undefined))out.weight_days++;
    if(day.estimates)out.estimate_days++;
  });
  return out;
}
const sum=(pages,key)=>pages.reduce((n,p)=>n+(p.data.counts[key]??0),0);

test('instructions: plain words for sections, estimates, counts and charts; Section 11 and Garmin texts unchanged; concise',async t=>{
  // Body status 1 appends BODY_STATUS_NOTE to the two validation descriptions only.
  // early-dose-1 adds one answer to answer_waiting_dose; take it out exactly before hashing.
  const added='{"enum":["taken","not_this_one"]}',parts=JSON.stringify(beforeChartTools(MCP_VALIDATION_TOOLS)).split(added);assert.equal(parts.length,2);
  const validation=JSON.parse(parts.join('{"const":"taken"}')).map(t=>({...t,description:withoutBodyStatus(t.description)}));
  // 148a drops "(Apple)" from the SDNN rule sentence only; restore it exactly before hashing.
  const SDNN_148A=['the same rule on SDNN against','the same rule on SDNN (Apple) against'];
  assert.equal(MCP_INSTRUCTIONS.split(SDNN_148A[0]).length,2,'the 148a sentence once');
  // 155a adds weight_average (the 7-day average, one decimal) to the precision only; remove it before hashing.
  const {weight_average,level_amount_iu,...PRECISION_BEFORE_155A}=ESTIMATE_PRECISION;assert.equal(weight_average,1);assert.equal(level_amount_iu,0);
  // Intervals.icu 2 retires the same-source rule (133) and rewrites only the compact baseline_7d rule; restore it exactly before hashing.
  const BASELINE_133='mean of same-source (and same HRV type) values D-6..D, day included; Section 11 sets no minimum count';
  assert.match(SIGNAL_METADATA_COMPACT.rules.baseline_7d,/^mean of the values the days D-6\.\.D use, day included, each day's value from whichever source the source rule picks that day/);
  const COMPACT_BEFORE_133={...SIGNAL_METADATA_COMPACT,rules:{...SIGNAL_METADATA_COMPACT.rules,baseline_7d:BASELINE_133}};
  for(const [name,value] of [['MCP_INSTRUCTIONS',MCP_INSTRUCTIONS.replace(...SDNN_148A)],['GARMIN_INSTRUCTIONS',GARMIN_INSTRUCTIONS],['SIGNAL_NOTE',SIGNAL_NOTE],['SIGNAL_METADATA_COMPACT',COMPACT_BEFORE_133],['ESTIMATE_PRECISION',PRECISION_BEFORE_155A],['MCP_VALIDATION_TOOLS',validation]])assert.equal(sha(value),UNCHANGED[name],name);
  // Round 5 part 2a: check_ins are the person's own ratings, as Facts and sources says (134c: no "felt"), and estimates
  // are the medicine level (131a).
  for(const phrase of ['metrics are recorded measurements','doses are logged doses and planned ones (occurrences)',"check_ins are the person's own ratings;",'side_effects are logged effects','records are settings and reminders',
    "estimates is Peakfade's estimated medicine level per medicine and day",'a model estimate from the logged doses, not a measurement','level_now is the estimate for now','Include estimates for medicine level or how much is in the body',
    'percent_of_both_peaks: the estimated level as a percentage of the highest level the model calculates after the latest dose','counts gives each section\'s total','scope this_page_only means add up all pages',
    'recorded values and estimates as separate, labelled series','one clear colour each','recorded values as a line through recorded days, broken where a day has no record','doses as markers or bars at dose times, not a line','one end-of-day value that does not show the rise in the hours after each dose','not a precise curve',
    'Estimates are not medical advice: describe and label, never suggest doses or timing'])assert.ok(MCP_DATA_INSTRUCTIONS.includes(phrase),phrase);
  // Same bound as the Section 11 text (MCP_INSTRUCTIONS.length<1200).
  assert.ok(MCP_DATA_INSTRUCTIONS.startsWith(' ')&&MCP_DATA_INSTRUCTIONS.length<1200,'concise: '+MCP_DATA_INSTRUCTIONS.length);
  assert.ok((MCP_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS+GARMIN_INSTRUCTIONS).length<3000);
  // Off means off: no Garmin wording outside the Garmin texts.
  for(const text of NEW_TEXTS)assert.doesNotMatch(text,/Garmin/);
  // Wording rules: describe and label; no advice, dose or timing recommendation, no em dash.
  for(const text of NEW_TEXTS){assert.doesNotMatch(text,/\b(you should|should take|recommend\w*|optimal|best (?:time|schedule|day)|when to take|increase your|reduce your)\b/i,text);assert.ok(!text.includes(String.fromCharCode(0x2014)));}
  for(const garminEnabled of [false,true]){
    const f=await mcpFixture(t,{garminEnabled}),c=await f.connect();
    const expected=MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS+(garminEnabled?GARMIN_INSTRUCTIONS:'');
    const init=await f.rpc(c.access_token,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}});
    const discover=await f.rpc(c.access_token,'server/discover',{},{modern:true});
    for(const r of [init,discover]){assert.deepEqual(Object.keys(r.body).sort(),['id','jsonrpc','result']);assert.equal(r.body.result.instructions,expected);}
  }
});

test('tool descriptions name estimates as the medicine level; nothing else in tools/list changes; it stays within 25,000 bytes',async t=>{
  for(const tools of [MCP_TOOLS,MCP_TOOLS_GARMIN]){
    assert.match(tools.find(x=>x.name==='get_daily_insight').description,/^Read daily records, signals and Peakfade's estimated medicine level \(estimates, level_now\), not a measurement\. Signals follow Section 11 wellness rules:/);
    assert.match(tools.find(x=>x.name==='get_period_insight').description,/^Read a period's daily records, signals and estimated medicine level per day \(estimates\)\. Section 11 wellness rules and get_daily_insight's notes apply,/);
  }
  assert.equal(sha(revert(MCP_TOOLS)),UNCHANGED.MCP_TOOLS_reverted);assert.equal(sha(revert(MCP_TOOLS_GARMIN)),UNCHANGED.MCP_TOOLS_GARMIN_reverted);
  for(const garminEnabled of [false,true]){
    const f=await mcpFixture(t,{garminEnabled}),c=await f.connect();
    for(const modern of [true,false]){const list=await f.rpc(c.access_token,'tools/list',{},{modern});assert.ok(Buffer.byteLength(list.text)<=25000,'tools/list '+garminEnabled+' '+modern+' '+Buffer.byteLength(list.text));}
  }
});

test('fixture month (19 Nov real-client test): exact counts per section, matching REST and the stored rows',async t=>{
  const f=await mcpFixture(t);seedMonth(f.db);f.set(MONTH_NOW);const c=await f.connect(),k=await f.key();
  const r=await f.tool(c.access_token,'get_period_insight',MONTH,{modern:true}),s=r.body.result.structuredContent;
  assert.deepEqual(Object.keys(r.body).sort(),['id','jsonrpc','result'],'strict JSON-RPC envelope unchanged');
  assert.equal(s.partial_page,false);assert.equal(s.next_cursor,null);
  assert.deepEqual(s.data.counts,{scope:'whole_period',days:19,doses:3,occurrences:0,check_ins:5,side_effects:0,days_with_weight:10,extra_weights:0,days_with_sleep:0,days_with_hrv:0,days_with_resting_hr:0,days_with_signals:0,days_with_estimates:16});
  assert.deepEqual(Object.keys(s.data).slice(0,3),['counts','chart_guide','days'],'totals and chart rules come before the days');
  assert.deepEqual(countPage(s),{days:19,doses:3,occurrences:0,check_ins:5,side_effects:0,weights:0,weight_days:10,estimate_days:16});
  assert.equal(MONTH_DOSES.length,3);assert.equal(MONTH_WEIGHTS.length,10);assert.equal(MONTH_CHECK_INS.length,5);
  assert.doesNotMatch(r.body.result.content[0].text,/counts cover this page only/);
  // The 2-9 Nov gap is a gap: no weight value is invented on those days.
  for(const day of s.data.days.filter(d=>d.day>'2026-11-01'&&d.day<'2026-11-10'))assert.equal(day.metrics,undefined,day.day);
  const rest=await f.call('/v1/subjects/self/period?from='+MONTH.from+'&to='+MONTH.to,k.key);assert.equal(rest.status,200);
  for(const key of ['doses','check_ins','side_effects','occurrences'])assert.equal(rest.body.data[key].length,s.data.counts[key],key);
  assert.equal(rest.body.data.weights.length,s.data.counts.days_with_weight+s.data.counts.extra_weights);
  // REST /v1 is unchanged: no AI output fields.
  assert.doesNotMatch(JSON.stringify(rest.body),/"counts"|chart_guide|"terms"/);
  // Nearby valid case: two check-ins on one day count as two items, not one day.
  f.db.sqlite.prepare("INSERT INTO check_ins(user_id,id,occurred_at,timezone,local_date,feeling,time_not_set,created_at,updated_at) VALUES('owner','second','2026-11-12T07:00:00.000Z','Europe/Copenhagen','2026-11-12','OK',0,?,?)").run('2026-11-12T07:00:00.000Z','2026-11-12T07:00:00.000Z');
  const again=(await f.tool(c.access_token,'get_period_insight',MONTH)).body.result.structuredContent;assert.equal(again.data.counts.check_ins,6);assert.equal(again.data.days.filter(d=>d.check_ins).length,5);
  // include: counts and the chart guide follow the requested sections only.
  const noEstimates=(await f.tool(c.access_token,'get_period_insight',{...MONTH,include:['metrics','doses','check_ins','side_effects','records']})).body.result.structuredContent.data;
  assert.equal(noEstimates.counts.days_with_estimates,undefined);assert.equal(noEstimates.estimate_metadata,undefined);assert.equal(noEstimates.chart_guide,CHART_GUIDE);
  const checkIns=(await f.tool(c.access_token,'get_period_insight',{...MONTH,include:['check_ins']})).body.result.structuredContent.data;
  assert.deepEqual(checkIns.counts,{scope:'whole_period',days:19,check_ins:6});assert.equal(checkIns.chart_guide,undefined);
  const estimates=(await f.tool(c.access_token,'get_period_insight',{...MONTH,include:['estimates']})).body.result.structuredContent.data;
  assert.deepEqual(estimates.counts,{scope:'whole_period',days:19,days_with_estimates:16});assert.equal(estimates.chart_guide,CHART_GUIDE);
});

test('estimates are explained in plain words; each daily value is for the end of the local day, or the read time today',async t=>{
  const f=await mcpFixture(t);seedMonth(f.db);f.set(MONTH_NOW);const c=await f.connect();
  const period=(await f.tool(c.access_token,'get_period_insight',MONTH)).body.result.structuredContent.data,meta=period.estimate_metadata;
  assert.deepEqual([meta.kind,meta.current_model,meta.model_revision,meta.percent_of_both_peaks],['app_estimate',true,1,'app peak and latest-dose peak'],'existing fields and values kept');
  assert.equal(meta.meaning,ESTIMATE_MEANING);assert.match(meta.meaning,/not a measurement and not medical advice/);
  assert.deepEqual(Object.keys(meta.terms),['estimate_at','dose_at','elapsed_minutes','day_since_dose','amount_mg','percent_of_both_peaks','phase'],'only terms for fields on this page');
  assert.match(meta.terms.percent_of_both_peaks,/percentage of the highest level the model calculates after the latest dose \(100 means at that peak\)/);
  for(const day of period.days.filter(d=>d.estimates)){
    const end=new Date(dayBoundary(nextDate(day.day),'Europe/Copenhagen')-1).toISOString();
    assert.equal(day.estimate_at,day.day==='2026-11-19'?new Date(MONTH_NOW).toISOString():end,day.day);
  }
  assert.equal(period.days.find(d=>d.day==='2026-11-05').estimate_at,'2026-11-05T22:59:59.999Z','23:59:59.999 in Copenhagen');
  const daily=(await f.tool(c.access_token,'get_daily_insight',{})).body.result.structuredContent.data;
  assert.equal(daily.estimate_metadata.terms.level_now,'the same estimate at level_now_at, the time of this read');assert.equal(daily.level_now_at,new Date(MONTH_NOW).toISOString());
  assert.equal(daily.counts.scope,'whole_period');assert.equal(daily.counts.days,14);
  // Unequal rounded percentages: both named fields are explained, the combined one is not.
  const sample=compactInsight({range:{timezone:'UTC'},days:[{day:'2026-10-01',estimate_at:'2026-10-01T23:59:59.999Z',medication_context:[{medication_id:'test',last_actual_dose_id:'dose',last_actual_at:'2026-10-01T00:00:00.000Z',time_since_last_dose_hours:2,calendar_days_since_last_dose:0,estimate:{amount_mg:1.2,percent_of_app_peak:33.55,latest_dose_percent:32.11,phase:'Rising'}}]}]});
  assert.ok(sample.estimate_metadata.terms.percent_of_app_peak&&sample.estimate_metadata.terms.latest_dose_percent);assert.equal(sample.estimate_metadata.terms.percent_of_both_peaks,undefined);
  assert.match(sample.estimate_metadata.terms.latest_dose_percent,/% of latest-dose peak/);
  const later=compactInsight({range:{timezone:'UTC'},days:[{day:'2026-10-01',medication_context:[{medication_id:'test',last_actual_dose_id:'dose',estimate:{amount_mg:1}}]}]},{explain_estimates:false,first_page:false});
  assert.deepEqual(Object.keys(later.estimate_metadata),['kind','current_model','model_revision','percent_of_both_peaks']);assert.equal(later.chart_guide,undefined);
});

test('continuation pages: counts are per page, add up exactly to the period, and page counts do not grow',async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',f.now());seedDailyHistory(f.db,{days:365});const c=await f.connect({bits:rights}),k=await f.key();
  const texts=[],pages=await allPages(f,c.access_token,'get_period_insight',{from:'2026-10-01',to:'2026-10-31'},{onPage:r=>texts.push(r.body.result.content[0].text)});
  assert.equal(pages.length,2,'same page count as the baseline');
  for(const [i,page] of pages.entries()){
    assert.equal(page.data.counts.scope,'this_page_only');assert.match(texts[i],/counts cover this page only: add the counts of every page for the whole period\./);
    assert.ok(Buffer.byteLength(JSON.stringify(page.data))<=MCP_PAGE_BYTES);
    const own=countPage(page);for(const [key,name] of [['days','days'],['doses','doses'],['occurrences','occurrences'],['check_ins','check_ins'],['side_effects','side_effects'],['weights','extra_weights'],['weight_days','days_with_weight'],['estimate_days','days_with_estimates']])assert.equal(page.data.counts[name],own[key],name);
  }
  assert.equal(pages[0].data.chart_guide,CHART_GUIDE);assert.equal(pages[0].data.estimate_metadata.meaning,ESTIMATE_MEANING);
  assert.equal(pages[1].data.chart_guide,undefined);assert.ok(pages[1].data.estimate_metadata);assert.equal(pages[1].data.estimate_metadata.meaning,undefined);assert.equal(pages[1].data.estimate_metadata.terms,undefined);
  assert.equal(sum(pages,'days'),31);
  const rest=[];let cursor;do{const r=await f.call('/v1/subjects/self/period?from=2026-10-01&to=2026-10-31'+(cursor?'&cursor='+encodeURIComponent(cursor):''),k.key);assert.equal(r.status,200);rest.push(r.body);cursor=r.body.next_cursor;}while(cursor);
  for(const key of ['doses','check_ins','side_effects','occurrences'])assert.equal(sum(pages,key),rest.reduce((n,p)=>n+p.data[key].length,0),key);
  // A dense year kept its baseline 20 pages until Body status 1: body_status.level on
  // each of its 365 signal days (about 30 bytes each) needs one more page (21).
  let calls=0;const year=[];cursor=undefined;
  do{const r=await f.tool(c.access_token,'get_period_insight',{from:'2025-11-17',to:'2026-11-16',...(cursor?{cursor}:{})},{modern:true}),s=r.body.result.structuredContent;year.push(s);assert.ok(Buffer.byteLength(JSON.stringify(s.data))<=MCP_PAGE_BYTES);cursor=s.next_cursor;if(++calls%70===0)f.set(f.now()+60000);}while(cursor);
  assert.ok(year.length<=21,'dense year pages '+year.length);assert.equal(sum(year,'days'),365);
});

test('a day split across pages is counted once; its rows are counted where they appear',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights});
  const insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,'2026-11-16T08:00:00.000Z',81)");
  for(let i=0;i<2005;i++)insert.run('extra-'+String(i).padStart(4,'0'));
  const pages=await allPages(f,c.access_token,'get_period_insight',{from:'2026-11-16',to:'2026-11-16'});
  assert.ok(pages.length>1&&pages.some(p=>p.data.days[0]?.continued));
  assert.equal(sum(pages,'days'),1);assert.equal(sum(pages,'days_with_weight')+sum(pages,'extra_weights'),2006);
  for(const key of ['doses','check_ins','side_effects','occurrences','days_with_estimates'])assert.equal(sum(pages,key),1,key);
  assert.ok(pages.every(p=>p.data.counts.scope==='this_page_only'));
});

test('a period whose first page has no estimates explains them on the first page that has them',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  f.db.sqlite.exec("DELETE FROM jabs WHERE user_id='owner'; DELETE FROM weights WHERE user_id='owner'");
  f.db.sqlite.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,timezone) VALUES('owner','first-dose','2026-10-20T08:00:00.000Z','semaglutide','ozempic',0.5,'site','Europe/Copenhagen')").run();
  const weight=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,notes) VALUES('owner',?,?,82,?)");
  for(let day='2026-08-01';day<='2026-11-16';day=new Date(Date.parse(day)+86400000).toISOString().slice(0,10))weight.run('w-'+day,day+'T07:00:00.000Z','n'.repeat(4000));
  const pages=await allPages(f,c.access_token,'get_period_insight',{from:'2026-08-01',to:'2026-11-16'}),first=pages.findIndex(p=>p.data.estimate_metadata);
  assert.ok(pages.length>3&&first>0,'first page has no estimates');
  assert.equal(pages[first].data.estimate_metadata.meaning,ESTIMATE_MEANING);assert.ok(pages[first].data.estimate_metadata.terms.estimate_at);
  for(const page of pages.slice(first+1))assert.equal(page.data.estimate_metadata?.meaning,undefined);
  for(const page of pages.slice(0,first))assert.equal(page.data.estimate_metadata,undefined);
  assert.equal(pages[0].data.chart_guide,CHART_GUIDE);assert.ok(pages.slice(1).every(p=>p.data.chart_guide===undefined));
  assert.equal(sum(pages,'days'),108);assert.equal(sum(pages,'days_with_weight'),108);assert.equal(sum(pages,'doses'),1);
});

test('page sizing includes counts and explanations; the final scope only shrinks the page',()=>{
  const data={range:{timezone:'UTC'},days:[],dayCount:60,dayAt:i=>({day:'2026-09-'+String(i%30+1).padStart(2,'0'),weights:[{id:'w'+i,kg:81,notes:'x'.repeat(250)}],medication_context:[{medication_id:'m',last_actual_dose_id:'d',estimate:{amount_mg:1,percent_of_app_peak:50,latest_dose_percent:50,phase:'Low'}}],estimate_at:'2026-09-01T23:59:59.999Z'})};
  const page=insightPage(data,{write:true},4000),size=Buffer.byteLength(JSON.stringify(page.data));
  assert.ok(page.kept>0&&page.kept<60);assert.ok(size<=4000,'sized with counts, chart guide and terms: '+size);
  assert.ok(page.data.counts&&page.data.chart_guide&&page.data.estimate_metadata.terms);
  const before=size;page.data.counts.scope='whole_period';assert.ok(Buffer.byteLength(JSON.stringify(page.data))<before);
  // Direct violation guard: a page that would not fit with the additions keeps fewer days.
  const without=insightPage(data,{write:true,first_page:false,explain_estimates:false},4000);assert.ok(without.kept>=page.kept);
  assert.deepEqual(compactCounts([{day:'d',doses:[{}],check_ins:[{},{}],metrics:[{weight_kg:1}],weights:[{}],occurrences:[{}],estimates:{m:{}}}],{include:['doses','check_ins'],continued:true}),{scope:'this_page_only',days:0,doses:1,occurrences:0,check_ins:2});
});
