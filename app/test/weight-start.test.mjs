import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { weightFacts,firstDoseDate,validateWeightStart } from '../public/lib/logs.js';
import { renderWeight,renderHomeWeight,profileSettings } from '../public/lib/logs-ui.js';
import { profilePayload } from '../public/lib/logs-controller.js';
import { titleLines,valueSources } from '../public/lib/intervals-ui.js';
import { settingsView } from '../public/lib/render.js';
import { weightStartFixture } from '../scripts/weight-start-previews.mjs';
import { bootApp } from './load-harness.mjs';
import { database } from './d1.mjs';
import { MCP_TOOLS } from '../server/mcp-tools.js';
import { mcpFixture,intent } from './mcp-fixtures.mjs';

const now=Date.parse('2026-11-25T12:00:00Z'),zone='Europe/Copenhagen';
const start='2026-11-01',before='2026-10-20',latest='2026-11-25';
const entry=(day,kg,time='08:00')=>({id:day+time,occurred_at:day+'T'+time+':00.000Z',kg});
const weights=[entry('2026-08-01',100),entry(before,84),entry(latest,78)];
const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} vs ${expected}`);

test('the Settings change handler enables and requires the date only while its choice is active',async()=>{
  const app=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#settings'});await app.finish();
  const input={value:start},label={querySelector:key=>key==='input'?input:null};
  const form={querySelector:key=>key==='[data-weight-start-date]'?label:null};
  assert.match(app.root.innerHTML,/name="weight_start_rule"/);
  for(const [value,chosen] of [['chosen_date',true],['first_dose',false],['chosen_date',true],['first_weigh_in',false]]){
    app.root.dispatch('change',{target:{name:'weight_start_rule',value,form,closest:()=>null}});
    assert.deepEqual([label.hidden,input.disabled,input.required,input.value],[!chosen,!chosen,chosen,start]);
  }
});

test('179a names only displayed providers and suppresses the Garmin-device note when Garmin has its own line',()=>{
  const data=weightStartFixture(),manual={source_id:'manual'},garmin={source_id:'garmin'},intervals={source_id:'intervals'};
  const names=rows=>[...titleLines(data,valueSources(data,rows)).matchAll(/<p class="source-attribution">([^<]+)<\/p>/g)].map(m=>m[1]);
  assert.deepEqual(names([manual,garmin]),['Includes data from Garmin']);
  assert.deepEqual(names([manual,intervals]),['Includes data from Intervals.icu','May include data from Garmin devices']);
  assert.deepEqual(names([manual,intervals,garmin]),['Includes data from Garmin','Includes data from Intervals.icu']);
  assert.deepEqual(names([manual]),[]);
  assert.equal(titleLines({...data,intervals_note:null},valueSources(data,[intervals])),'<p class="source-attribution">Includes data from Intervals.icu</p>');
});

test('the first local dose starts the span; nearest earlier weight supplies only the baseline',()=>{
  const dose=firstDoseDate([{occurred_at:latest+'T12:00:00Z'},{occurred_at:'2026-10-31T23:30:00Z'}],zone);
  assert.equal(dose,start);
  const facts=weightFacts(weights,now,zone,{height_cm:200},dose);
  assert.deepEqual([facts.start_rule,facts.start_date,facts.baseline_weigh_in_date,facts.days],['first_dose',start,before,24]);
  assert.equal(facts.sinceFirst,-6);close(facts.perWeek,-6*7/24);close(facts.percent,-6/84*100);
  assert.deepEqual([facts.startBMI,facts.currentBMI,facts.bmiChange],[21,19.5,-1.5]);
  const sameDay=weightFacts([...weights,entry(start,83),entry(start,82,'18:00')],now,zone,{},dose);
  assert.deepEqual([sameDay.first.kg,sameDay.baseline_weigh_in_date,sameDay.sinceFirst],[82,start,-4]);
  const after=weightFacts([entry('2026-11-04',83),weights.at(-1)],now,zone,{},dose);
  assert.deepEqual([after.start_date,after.baseline_weigh_in_date,after.sinceFirst,after.days],[start,'2026-11-04',-5,24]);
  close(after.perWeek,-5*7/24);
});

test('first weigh-in, no dose fallback, selected dates and periods without a comparable weight',()=>{
  const calc=(setting,dose)=>weightFacts(weights,now,zone,{weight_change_start:setting,height_cm:200,goal_weight_kg:75},dose);
  assert.equal(firstDoseDate([],zone),null);
  const fallback=calc(null,null);assert.deepEqual([fallback.start_rule,fallback.start_date,fallback.sinceFirst],['first_weigh_in','2026-08-01',-22]);
  assert.deepEqual(calc('first_weigh_in',start),fallback);
  const chosen=calc('2026-10-30',start);assert.deepEqual([chosen.start_rule,chosen.start_date,chosen.baseline_weigh_in_date,chosen.days],['chosen_date','2026-10-30',before,26]);
  for(const key of ['fourWeeks','average7d','trend28dPerWeek','toGoal','last','currentBMI'])assert.deepEqual(chosen[key],fallback[key],key);
  const future=calc('2026-12-01',start);assert.equal(future.first,undefined);assert.equal(future.sinceFirst,null);
  const old=weightFacts(weights,Date.parse('2026-11-05'),zone,{height_cm:200},start);
  assert.deepEqual([old.last.kg,old.baseline_weigh_in_date,old.startBMI,old.sinceFirst,old.perWeek],[84,before,21,null,null]);
  const empty=weightFacts([],now,zone);assert.deepEqual([empty.start_date,empty.baseline_weigh_in_date,empty.sinceFirst],[null,null,null]);
  for(const invalid of [undefined,{},false,'','first_dose','2026-02-29','2200-01-01'])assert.throws(()=>validateWeightStart(invalid));
});

test('Profile saves each owner choice; the coach sees the saved rule without the control',()=>{
  const data=weightStartFixture(),fields={height_cm:'180',goal_weight:''},choice=(rule,date)=>profilePayload({...fields,weight_start_rule:rule,weight_start_date:date},data.settings);
  assert.equal(choice('first_dose').weight_change_start,null);
  assert.equal(choice('first_weigh_in').weight_change_start,'first_weigh_in');
  assert.equal(choice('chosen_date',start).weight_change_start,start);
  for(const [rule,date] of [['other',start],['chosen_date',''],['chosen_date','2026-02-30']])assert.throws(()=>choice(rule,date));
  assert.equal(Object.hasOwn(profilePayload(fields,data.settings),'weight_change_start'),false);
  assert.match(profileSettings(data,now),/<option value="first_dose" selected>/);
  assert.match(profileSettings(data,now),/<label data-weight-start-date hidden>/);
  const coach={...data,settings:{...data.settings,weight_change_start:start},view_context:{role:'planning',shared_name:'Alex'}};
  assert.doesNotMatch(settingsView(coach,{now}).html,/name="weight_start_rule"/);
  assert.match(renderWeight(coach,{now}),/Count weight change from: 1 Nov 2026/);
});

test('0034 applies to a populated 0033 schema and audits inserts, changed fields and deletes once',t=>{
  const db=database({weightStart:false});t.after(()=>db.close());const sql=db.sqlite;
  sql.exec("INSERT INTO users(user_id,email) VALUES('p','p@example.test'); INSERT INTO settings(user_id,timezone,height_cm) VALUES('p','UTC',180)");
  const old=sql.prepare("SELECT * FROM settings WHERE user_id='p'").get();
  sql.exec(readFileSync(new URL('../migrations/0034_weight_change_start.sql',import.meta.url),'utf8'));
  assert.deepEqual({...sql.prepare("SELECT * FROM settings WHERE user_id='p'").get()},{...old,weight_change_start:null});
  assert.equal(sql.prepare("SELECT count(*) n FROM api_health_audit").get().n,0);
  sql.exec("INSERT INTO api_write_context(user_id,request_id,actor_id,grant_id,label,occurred_at) VALUES('p','req','p','grant','Scale',1)");
  const update=sql.prepare("UPDATE settings SET weight_change_start=? WHERE user_id='p'");
  for(const bad of ['2026-02-30','2026-13-01','2026-00-01','1899-12-31','bogus','first_dose'])assert.throws(()=>update.run(bad),/CHECK/);
  update.run(start);update.run(start);
  sql.exec("DELETE FROM settings WHERE user_id='p'; INSERT INTO settings(user_id,weight_change_start) VALUES('p','first_weigh_in')");
  const rows=sql.prepare("SELECT * FROM api_health_audit ORDER BY audit_order").all();
  assert.deepEqual(rows.map(r=>[r.action,r.entity_kind,r.visibility,r.actor_id]),['edited','deleted','created'].map(a=>[a,'settings','owner','p']));
  assert.deepEqual(JSON.parse(rows[0].before_json),{weight_change_start:null});assert.deepEqual(JSON.parse(rows[0].after_json),{weight_change_start:start});
  assert.deepEqual([JSON.parse(rows[1].before_json).weight_change_start,rows[1].after_json,rows[2].before_json,JSON.parse(rows[2].after_json).weight_change_start],[start,null,null,'first_weigh_in']);
});

test('real REST and MCP reads agree with Weight and Overview; owner updates export, coach settings are read-only',async t=>{
  const f=await mcpFixture(t);f.set(now);
  const sql=f.db.sqlite;
  sql.exec("UPDATE jabs SET occurred_at='2026-10-31T23:30:00Z' WHERE user_id='owner'; DELETE FROM weights WHERE user_id='owner'; UPDATE settings SET height_cm=200 WHERE user_id='owner'");
  const insert=sql.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,?,?)");
  for(const w of weights)insert.run(w.id,w.occurred_at,w.kg);
  const k=await f.key('owner',{can_write:true}),c=await f.connect({bits:['can_read','can_write']}),context='coach:'+f.link();
  const ck=await f.key('coach',{can_write:true,people:[context]});
  const snap=async(key=k.key,subject='self')=>(await f.call('/v1/subjects/'+encodeURIComponent(subject)+'/snapshot?context_days=1',key)).body.data;
  const data={...weightStartFixture(),settings:{timezone:zone,height_cm:200},raw_weights:weights,weights,daily_metric_values:[],jabs:[{...weightStartFixture().jabs[0],occurred_at:'2026-10-31T23:30:00Z'}]};
  const app=renderWeight(data,{now}),overview=renderHomeWeight(data,{now});
  assert.match(app,/From 1 Nov 2026 to 25 Nov 2026/);assert.match(app,/Since start: -6.0 kg/);
  assert.match(app,/Average per week: -1.8 kg per week/);assert.match(app,/Percent since start: -7.1%/);assert.match(app,/BMI change: -1.5/);
  assert.match(overview,/-6\.0\s*kg since start/);
  const snapshot=await snap(),api=snapshot.weight;
  assert.deepEqual(api,snapshot.days.at(-1).weight);
  const period=await f.call('/v1/subjects/self/period?from=2026-11-25&to=2026-11-25',k.key);
  assert.deepEqual(period.body.data.days[0].weight,api);
  assert.deepEqual([api.start_date,api.start_rule,api.baseline_weigh_in_date,api.days,api.sinceFirst,api.bmiChange],[start,'first_dose',before,24,-6,-1.5]);
  close(api.percent,-6/84*100);close(api.perWeek,-6*7/24);
  const response=await f.tool(c.access_token,'get_daily_insight',{context_days:1});
  const compact=response.body.result.structuredContent.data.weight_facts;
  assert.deepEqual([compact.start_date,compact.start_rule,compact.baseline_weigh_in_date,compact.since_first_kg,compact.per_week_kg,compact.percent_change,compact.start_bmi,compact.bmi_change],[start,'first_dose',before,-6,-1.8,-7.1,21,-1.5]);
  const full={timezone:zone,time_format:'24'};
  const save=async body=>f.save(k.key,'settings',{...full,...body},{method:'PUT',token:await f.version(k.key)});
  assert.equal((await save({weight_change_start:'2026-02-30'})).status,422);
  assert.equal((await save({weight_change_start:'first_weigh_in'})).status,200);
  assert.equal((await save({})).status,200);
  assert.equal((await snap()).weight.sinceFirst,-22);
  const exported=await f.mutate('export/data.json','GET');
  assert.equal(exported.body.tables.settings[0].weight_change_start,'first_weigh_in');
  const owner=await snap(),coach=await snap(ck.key,context);assert.deepEqual(coach.weight,owner.weight);
  assert.equal(coach.settings.weight_change_start,'first_weigh_in');
  assert.equal((await f.save(ck.key,'settings',{...full,weight_change_start:start},{context,method:'PUT',token:await f.version(ck.key,context)})).status,403);
  const saved=await f.tool(c.access_token,'save_record',{type:'settings',record:{...full,weight_change_start:'2026-10-30'},expected_version:await f.mcpVersion(c.access_token),idempotency_key:intent(now)});
  assert.equal(saved.body.result.isError,false);
  const changed=(await snap()).weight;
  assert.deepEqual([changed.start_rule,changed.start_date,changed.baseline_weigh_in_date,changed.days],['chosen_date','2026-10-30',before,26]);
  const changedMcp=(await f.tool(c.access_token,'get_period_insight',{from:latest,to:latest})).body.result.structuredContent.data.weight_facts;
  assert.deepEqual([changedMcp.start_date,changedMcp.start_rule,changedMcp.baseline_weigh_in_date,changedMcp.per_week_kg],['2026-10-30','chosen_date',before,Number(changed.perWeek.toFixed(1))]);
  for(const tool of MCP_TOOLS.filter(t=>['get_daily_insight','get_period_insight'].includes(t.name)))assert.match(tool.description,/start_date \(start_rule\).*baseline_weigh_in_date/);
  assert.equal((await save({weight_change_start:null})).status,200);
  assert.equal((await snap()).weight.start_rule,'first_dose');
});

test('four offline review pages cover the start date, settings and the mixed-source title',()=>{
  const names=['01-weight-since-start-phone','02-settings-start-phone','03-overview-desktop-dark','04-title-lines-phone'];
  const pages=names.map((name,i)=>{
    const html=readFileSync(new URL('../../previews/weight-start/'+name+'.html',import.meta.url),'utf8');
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.doesNotMatch(html,/<form\b|<script\b|\d(?:dvh|svh|lvh|vh|vmin|vmax)\b|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)|<(?:link|img|iframe)\b[^>]*(?:href|src)="(?:https?:|\/)/i,name);
    assert.ok(html.includes('--preview-width:'+(i===2?1440:390)+'px'));assert.ok(html.includes('data-theme="'+(i===2?'dark':'light')+'"'));
    return html.split('<body>')[1];
  });
  assert.match(pages[0],/<h2>Weight<\/h2>/);assert.match(pages[0],/From 1 Nov 2026 to 25 Nov 2026/);
  assert.match(pages[1],/<option value="chosen_date" selected>A date you choose/);assert.match(pages[1],/<label data-weight-start-date>Start date<input[^>]*value="2026-11-01" required/);
  assert.match(pages[2],/3\.6\s*kg since start/);
  assert.match(pages[3],/<h1>Weight<\/h1><p class="source-attribution">Includes data from Garmin<\/p><p class="source-attribution">Includes data from Intervals\.icu<\/p>/);
  assert.equal((pages[3].match(/class="source-attribution"/g)??[]).length,2);
  assert.ok(!pages[3].includes('May include data from Garmin devices'));
  assert.match(pages[3],/2026-08-18/,'graph includes the older imported weights');
});
