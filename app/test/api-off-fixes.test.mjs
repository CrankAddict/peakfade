import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { APP_METRIC_LIMITS } from '../server/metric-data.js';
import { database } from './d1.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { loadMetricWeights, withEffectiveWeights, weightEntries } from '../public/lib/daily-metrics.js';
import { loadWellness, wellnessValues } from '../public/lib/wellness.js';
import { recapHistoryStart, recapNavigation, weekStart } from '../public/lib/recap.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { weightDate } from '../public/lib/logs.js';
import { localDate, addDays } from '../public/lib/planner.js';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';

// api-off-fixes-1 (Daniel 60624, 16a). With the API switch off, Garmin and Intervals.icu values show
// as with it on (8a); values from keys and AI connections stay hidden. Imported weights are paged to
// the end, and Recap starts at the first value it shows. Made-up data.
const NOW=Date.parse('2026-12-01T12:00:00Z'),ZONE='Europe/Copenhagen',TODAY='2026-12-01';
const LABELS={garmin:'Garmin',intervals:'Intervals.icu','intervals-sdnn':'Intervals.icu','key:watch':'Watch',manual:'Manual'};
const kindOf=id=>id==='manual'?'manual':id.startsWith('key:')?'api_key':'provider';
const UNITS={weight:'kg',hrv:'ms',resting_hr:'bpm',sleep_hours:'h'};
const pages=count=>Math.ceil(count/APP_METRIC_LIMITS.weights)-1;
// Every third day Garmin, then Intervals.icu, then a key: 900 weights on 900 days, so the first page
// (the oldest 256) ends in the past. HRV, resting heart rate and sleep begin earlier still.
const WEIGHTS=Array.from({length:900},(_,i)=>({source:['garmin','intervals','key:watch'][i%3],metric:'weight',day:addDays(TODAY,i-899),value:70+i/100}));
const FIRST={garmin:addDays(TODAY,-920),intervals:addDays(TODAY,-940),'intervals-sdnn':addDays(TODAY,-950),'key:watch':addDays(TODAY,-1000),manual:addDays(TODAY,-905)};
const BODY=[...Object.entries(FIRST).map(([source,day])=>({source,metric:'hrv',day,value:50,type:source==='intervals-sdnn'?'SDNN':'RMSSD'})),{source:'garmin',metric:'sleep_hours',day:TODAY,value:7.5},{source:'key:watch',metric:'resting_hr',day:TODAY,value:58}];
function seedRows(DB,uid,rows){
  const sql=DB.sqlite,sources=new Set();sql.exec('BEGIN');
  for(const [i,row] of rows.entries()){
    if(!sources.has(row.source)){sources.add(row.source);sql.prepare('INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES(?,?,?,?,?,?)').run(uid,row.source,kindOf(row.source),LABELS[row.source],row.source==='intervals-sdnn'?'SDNN':'RMSSD',NOW-sources.size);}
    sql.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,source_label,source_kind,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid,`${row.source}-${row.metric}-${i}`,row.source,row.metric,row.day,ZONE,row.value,UNITS[row.metric],row.value,UNITS[row.metric],row.type??null,LABELS[row.source],kindOf(row.source),NOW,NOW);
  }
  sql.exec('COMMIT');
}
async function person(t,{api=false,garmin=true,intervals=true,rows=[...WEIGHTS,...BODY]}={}){
  const DB=database();t.after(()=>DB.close());const requests=[];
  const at=user=>createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW,apiEnabled:api,garminEnabled:garmin,intervalsEnabled:intervals});
  const apps={owner:at('owner'),coach:at('coach')};
  const call=(user='owner',context)=>async(path,method='GET',body)=>{
    requests.push(path);
    const response=await apps[user].fetch(new Request('https://app.peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{})},body:body?JSON.stringify(body):undefined}),{DB});
    if(!response.ok)throw Object.assign(new Error(await response.text()),{status:response.status});
    return response.json();
  };
  const own=call();await own('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true});
  const uid=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='owner@example.test'").get().user_id;seedRows(DB,uid,rows);
  // What the app does at load: the bootstrap, then both histories to the end, then the weights it shows.
  const load=async(api=own)=>{
    requests.length=0;let next=await api('bootstrap');const first=next;
    next=await loadMetricWeights(next,api);next=await loadWellness(next,api);
    return {first,paged:next,data:withEffectiveWeights(next),weightPages:requests.filter(p=>p.startsWith('measurements?cursor=')).length};
  };
  return {DB,uid,own,call,load};
}
const days=data=>data.weights.map(w=>weightDate(w,ZONE)).sort();
const expected=shown=>WEIGHTS.filter(w=>shown.includes(w.source)).map(w=>w.day).sort();

test('16a: with the switch off, the weights shown are every Garmin and Intervals.icu weight and no other, whatever is enabled',async t=>{
  for(const [garmin,intervals,shown] of [[true,true,['garmin','intervals']],[true,false,['garmin']],[false,true,['intervals']]]){
    const p=await person(t,{garmin,intervals}),{first,paged,data,weightPages}=await p.load(),label=JSON.stringify({garmin,intervals});
    // The bootstrap still carries one page, the oldest 256, and says where the rest begins.
    assert.equal(first.api_enabled,false);assert.equal(first.daily_metric_values.length,APP_METRIC_LIMITS.weights);assert.ok(first.metric_weights_cursor);
    assert.ok(first.daily_metric_values.at(-1).local_date<addDays(TODAY,-600),'the first page alone ends in the past');
    assert.equal(weightPages,pages(900),label);assert.equal(paged.metric_weights_cursor,null);
    // The later pages hold exactly what shows: no row twice, none lost, none from a key or a connection that is off.
    const later=paged.daily_metric_values.slice(256);assert.deepEqual(paged.daily_metric_values.slice(0,256),first.daily_metric_values);
    assert.deepEqual(later.map(r=>r.local_date),WEIGHTS.slice(256).filter(w=>shown.includes(w.source)).map(w=>w.day));assert.ok(later.every(r=>shown.includes(r.source_id)));
    assert.deepEqual(days(data),expected(shown),label);assert.ok(data.weights.every(w=>shown.includes(w.source_id)));
    assert.equal(weightDate(data.weights[0],ZONE),expected(shown).at(-1),'the newest first');
    assert.deepEqual(weightEntries(data).map(w=>w.source_id).filter(id=>!shown.includes(id)),[],'the entries list too');
  }
});
test('16a: the switch on is unchanged, and with nothing enabled nothing more is read and nothing imported shows',async t=>{
  const on=await (await person(t,{api:true})).load();assert.equal(on.weightPages,pages(900));assert.equal(new Set(on.paged.daily_metric_values.map(r=>r.id)).size,900);assert.deepEqual(days(on.data),expected(['garmin','intervals','key:watch']));
  // The switch on, the connections off: imported values all follow the switch, as before.
  const keys=await (await person(t,{api:true,garmin:false,intervals:false})).load();assert.deepEqual(days(keys.data),expected(['garmin','intervals','key:watch']));
  const none=await (await person(t,{garmin:false,intervals:false})).load();
  assert.equal(none.weightPages,0);assert.deepEqual(none.data.weights,[]);assert.equal(none.paged.metric_weights_cursor,none.first.metric_weights_cursor);
  // A read without the field (an older reply) is not paged, as before; nor is a history that fits one page.
  let asked=0;const api=async()=>{asked++;};const bare={metric_weights_cursor:'x',daily_metric_values:[]};
  assert.equal(await loadMetricWeights(bare,api),bare);assert.equal(asked,0);
  const small=await (await person(t,{rows:WEIGHTS.slice(-256)})).load();assert.equal(small.weightPages,0);assert.deepEqual(days(small.data),WEIGHTS.slice(-256).filter(w=>w.source!=='key:watch').map(w=>w.day).sort());
});
test('16a, 29a: with the switch off, Settings lists the newest Garmin and Intervals.icu weight and no line of a key',async t=>{
  const p=await person(t),{first,data}=await p.load();
  const line=(view,label)=>new RegExp(`<h3>Weight</h3><ul[^>]*>(?:(?!</ul>)[\\s\\S])*<li><strong>${label.replace('.','\\.')}</strong><span>([^<]*)</span>`).exec(renderMetricSettings(view,{now:NOW}))?.[1].replaceAll('\u00a0',' ');
  const text=source=>{const w=WEIGHTS.findLast(v=>v.source===source),day=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(w.day+'T12:00Z'));return `${w.value.toFixed(1)} kg · ${day}`;};
  assert.equal(line(data,'Garmin'),text('garmin'));assert.equal(line(data,'Intervals.icu'),text('intervals'));
  assert.equal(line(data,'Watch'),undefined);const on=await (await person(t,{api:true})).load();assert.equal(line(on.data,'Watch'),text('key:watch'),'with the switch on it is listed');assert.notEqual(line(data,'Garmin'),line(withEffectiveWeights(first),'Garmin'));
});
test('16a: Manual weigh-ins keep counting first over the later pages, and a key\'s value on the same day never shows',async t=>{
  const last=WEIGHTS.at(-3),next=WEIGHTS.at(-2);assert.deepEqual([last.source,next.source],['garmin','intervals']);
  const p=await person(t,{rows:[...WEIGHTS,{source:'key:watch',metric:'weight',day:last.day,value:99},...BODY]});
  await p.own('weights','POST',{date:next.day,occurred_at:null,kg:81.5,notes:'',source:'manual'});
  const {data}=await p.load();
  assert.deepEqual(data.weights.filter(w=>weightDate(w,ZONE)===last.day).map(w=>w.kg),[last.value]);assert.deepEqual(data.weights.filter(w=>weightDate(w,ZONE)===next.day).map(w=>w.kg),[81.5]);
});
test('16a: a coach gets the same weights under the same rule; pages keep their checks with the switch off',async t=>{
  const p=await person(t);await p.call('coach')('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true});
  const coach=p.DB.sqlite.prepare("SELECT user_id FROM users WHERE email='coach@example.test'").get().user_id,link=crypto.randomUUID();
  p.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,p.uid,coach,'Sample person','',0,'K4P8','WXYZ',NOW);
  const view=await p.load(p.call('coach','coach:'+link)),own=await p.load();
  assert.equal(view.weightPages,pages(900));assert.deepEqual(days(view.data),days(own.data));assert.ok(view.first.view_context);
  // Another person's read, a stale cursor and a changed view are refused as with the switch on.
  const other=await p.call('coach')('measurements?cursor='+encodeURIComponent(own.first.metric_weights_cursor)).catch(error=>error);assert.ok(other.status>=400||!other.daily_metric_values.length);
  let current=true;await assert.rejects(loadMetricWeights(own.first,async path=>{const page=await p.own(path);current=false;return page;},()=>current),error=>error.stale===true);
  await assert.rejects(loadMetricWeights(own.first,async path=>({...await p.own(path),metric_version:'different'})),/Measurements changed/);
  await assert.rejects(loadMetricWeights(own.first,async()=>({metric_version:own.first.metric_version,daily_metric_values:[],metric_weights_cursor:own.first.metric_weights_cursor})),/could not be loaded/);
});
test('16a: the real app with the switch off pages the weights at load and at the Overview refresh, and shows the newest',async t=>{
  const seed=async({DB})=>seedRows(DB,DB.sqlite.prepare("SELECT user_id FROM users WHERE email='owner@example.test'").get().user_id,[...WEIGHTS,...BODY]);
  const newest=WEIGHTS.at(-2),text=newest.value.toFixed(1),asked=h=>h.requests.filter(r=>r.path.startsWith('measurements?cursor=')).length,plain=h=>h.$('#app').textContent.replaceAll(' ',' ');
  const off=await bootApp(t,{now:NOW,hash:'#wellness',seed,app:{apiEnabled:false,garminEnabled:true,intervalsEnabled:true}});await settle(60);
  assert.equal(asked(off),pages(900));assert.match(plain(off),new RegExp(`Weight${text.replace('.','\\.')} kg30 Nov 2026`));
  assert.doesNotMatch(plain(off),/79\.0 kg1 Dec 2026/,'the key\'s newer weight follows the switch');
  // Overview's own refresh (the window gets the focus again) reads the pages again and keeps them.
  await off.go('#home');const before=asked(off);await off.fire('focus');await settle(60);assert.equal(asked(off),before+pages(900));
  await off.go('#wellness');assert.match(plain(off),new RegExp(`Weight${text.replace('.','\\.')} kg30 Nov 2026`));
  const none=await bootApp(t,{now:NOW,hash:'#wellness',seed,app:{apiEnabled:false,garminEnabled:false,intervalsEnabled:false}});await settle(60);assert.equal(asked(none),0);assert.match(plain(none),/WeightNothing logged yet\./);
  const on=await bootApp(t,{now:NOW,hash:'#wellness',seed,app:{apiEnabled:true,garminEnabled:true,intervalsEnabled:true}});await settle(60);assert.equal(asked(on),pages(900));assert.match(plain(on),/Weight79\.0 kg1 Dec 2026/);
});

test('16a: with the switch off, Recap starts at the first value it shows: Garmin, Intervals.icu and Manual, never a key\'s',async t=>{
  for(const [garmin,intervals,day] of [[true,true,FIRST['intervals-sdnn']],[true,false,FIRST.garmin],[false,true,FIRST['intervals-sdnn']],[false,false,FIRST.manual]]){
    const p=await person(t,{garmin,intervals}),{data}=await p.load(),label=JSON.stringify({garmin,intervals});
    assert.equal(recapHistoryStart(data,NOW),day,label);
    // Exactly the first of the values Wellness and the weights show.
    assert.equal(recapHistoryStart(data,NOW),[...wellnessValues(data).map(r=>r.local_date),...days(data)].sort()[0],label);
    assert.equal(data.metric_summary.first_date,FIRST['key:watch'],'the summary covers every source, so it cannot be the start');
    const nav=recapNavigation(data,{now:NOW,anchor:'1900-01-01'});assert.equal(nav.start,weekStart(day));assert.equal(nav.canPrevious,false);assert.equal(recapNavigation(data,{now:NOW,period:'month',anchor:'1900-01-01'}).start,day.slice(0,7)+'-01');
  }
  const on=await (await person(t,{api:true})).load();assert.equal(recapHistoryStart(on.data,NOW),FIRST['key:watch'],'the switch on is unchanged');
});
test('16a: a Garmin or Intervals.icu weight alone starts Recap too; a value dated after today or from a key does not',()=>{
  const row=(source_id,metric,local_date)=>({id:source_id+local_date,source_id,source_kind:kindOf(source_id),metric,local_date});
  const base={settings:{timezone:ZONE},api_enabled:false,garmin_enabled:true,intervals_enabled:true,jabs:[{occurred_at:'2026-11-20T08:00:00Z'}]};
  for(const id of ['garmin','intervals']){
    assert.equal(recapHistoryStart({...base,daily_metric_values:[row(id,'weight','2025-03-04')]},NOW),'2025-03-04',id);
    assert.equal(recapHistoryStart({...base,wellness_values:[row(id,'resting_hr','2025-03-05')]},NOW),'2025-03-05',id);
    assert.equal(recapHistoryStart({...base,[id+'_enabled']:false,daily_metric_values:[row(id,'weight','2025-03-04')],wellness_values:[row(id,'hrv','2025-03-04')]},NOW),'2026-11-20',id+' switched off');
  }
  for(const data of [{daily_metric_values:[row('key:watch','weight','2025-03-04')]},{wellness_values:[row('key:watch','hrv','2025-03-04')]},{metric_summary:{first_date:'2025-03-04'}},{wellness_values:[row('key:garmin','hrv','2025-03-04')]}])
    assert.equal(recapHistoryStart({...base,...data},NOW),'2026-11-20',JSON.stringify(data));
  for(const key of ['wellness_values','daily_metric_values'])assert.equal(recapHistoryStart({...base,jabs:[],[key]:[row('garmin',key==='wellness_values'?'hrv':'weight','2099-01-01')]},NOW),'',key);
  // With the switch on, or without the field, every source counts as before.
  for(const api of [true,undefined])assert.equal(recapHistoryStart({...base,api_enabled:api,wellness_values:[row('key:watch','hrv','2025-03-04')]},NOW),'2025-03-04');
  assert.equal(recapHistoryStart({...base,api_enabled:true,metric_summary:{first_date:'2025-03-04'}},NOW),'2025-03-04');
  assert.equal(localDate(NOW,ZONE),TODAY);
});
test('16a: Recap can be turned back to the first imported week, whose values are there to see',async t=>{
  const p=await person(t),{data}=await p.load(),day=FIRST['intervals-sdnn'],from=weekStart(day),week=await p.own(`measurements?from=${from}&to=${addDays(from,6)}&version=${encodeURIComponent(data.metric_version)}`);
  const html=renderRecap({...data,...week},{now:NOW,anchor:day});
  assert.match(html,/<p class="fine">First period with entries\.<\/p>/);assert.match(html,new RegExp(`data-recap-cell="measurement-hrv-${day}"[^>]*aria-label="[^"]*HRV, 50 ms · SDNN`));
});
test('16a: app.js leaves the paging rule to loadMetricWeights, and the shell version',()=>{
  const read=path=>readFileSync(new URL(path,import.meta.url),'utf8'),app=read('../public/app.js');
  assert.equal((app.match(/loadMetricWeights\(/g)??[]).length,2);assert.doesNotMatch(app,/api_enabled&&next\.metric_weights_cursor/);
  assert.equal(SHELL_VERSION,'settings-fixes-1');
});
