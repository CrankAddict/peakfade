import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp, mutateRecord } from '../server/worker.js';
import { createApiReader } from '../server/api-reads.js';
import { createOAuth } from '../server/oauth.js';
import { COMBINATION_ENABLED, CAPABILITY_HEADER, APP_CAPABILITY, capableClient, namesCombination } from '../server/combination.js';
import { MCP_TOOLS, MCP_VALIDATION_TOOLS, MCP_TOOLS_COMBINATION, MCP_COMBINATION_VALIDATION_TOOLS, COMBINATION_TOOL_NOTES, schemaAccepts } from '../server/mcp-tools.js';
import { APP_CAPABILITIES, createApiClient, createActivityReporter, renderLoadError, errorText } from '../public/lib/session.js';
import { english } from '../public/lib/i18n/translator.js';
import { graphData } from '../public/lib/planner-ui.js';
import { phaseAt } from '../public/lib/phases.js';
import { UPCOMING_DAYS } from '../public/lib/planner.js';
import { levelAt } from '../public/lib/engine.js';
import { reportModel } from '../public/lib/report.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { mcpFixture, intent, modernMeta } from './mcp-fixtures.mjs';
import { writeFixture, SECRET } from './api-write-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { decodeCompact } from './mcp-compact-fixtures.mjs';

// dose-enable-1 (Glemway/CagriSema step 12, PLAN CP13): the enable step. The switch is on, the app says what it can show on
// every /api call, and the Worker answers an app window from before that header 409 app_update_required only for a subject
// with CagriSema or Glemway records and for a write of either product.
const UPDATE=Object.freeze({error:'Peakfade has been updated. Reload to continue.',code:'app_update_required'});
const NOW=Date.parse('2026-12-01T12:00:00Z'),ZONE='Europe/Copenhagen',DAY=86400000;
const parsed=text=>{try{return JSON.parse(text);}catch{return null;}};

// Several people on one database: X-Test-User picks the signed-in person; capable:false is a window from before the header.
function appOf(DB,{enabled=true,now=NOW}={}){
  const app=createApp({authenticate:async request=>({email:request.headers.get('X-Test-User')+'@example.test',verified:true}),now:()=>now,combinationEnabled:enabled});
  return async(user,path,{method='GET',body,capable=true,context}={})=>{
    const headers={'X-Test-User':user,...(body!==undefined?{'Content-Type':'application/json'}:{}),...(capable?{[CAPABILITY_HEADER]:APP_CAPABILITIES}:{}),...(context?{'X-Peakfade-Context':context}:{})};
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})}),{DB});
    const text=await response.text();return {status:response.status,text,body:parsed(text)};
  };
}
const jab=(medication_id,occurred_at,dose,extra={})=>({medication_id,occurred_at,timezone:ZONE,dose,site_id:'site-1',notes:'',...extra});
const weekly=(medication_id,dose)=>({medication_id,rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-12-02',dose});
async function people(t,{enabled=true}={}){
  const DB=database();t.after(()=>DB.close());const call=appOf(DB,{enabled});
  const ok=async(user,path,method='GET',body,status=200)=>{const r=await call(user,path,{method,body});assert.equal(r.status,status,`${user} ${path}: ${r.text}`);return r.body;};
  // Mira switched from Wegovy to Glemway; Sam takes Wegovy only; Cole is a planning coach for both.
  for(const user of ['mira','sam','cole'])await ok(user,'settings','PUT',{timezone:ZONE,time_format:'24'});
  await ok('mira','jabs','POST',jab('wegovy','2026-11-17T08:00:00.000Z',2.4),201);
  await ok('mira','jabs','POST',jab('glemway','2026-11-24T08:00:00.000Z',2.4),201);
  await ok('sam','jabs','POST',jab('wegovy','2026-11-24T08:00:00.000Z',2.4),201);
  const samPlan=await ok('sam','plans','POST',weekly('wegovy',2.4),201);
  const uid=user=>DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(user+'@example.test').user_id;
  const link=owner=>{const id=crypto.randomUUID();DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id,uid(owner),uid('cole'),'Shared '+owner,'',1,owner==='mira'?'0001':'0002','WXY'+owner[0].toUpperCase(),NOW);return 'coach:'+id;};
  return {DB,call,ok,uid,samPlan,links:{mira:link('mira'),sam:link('sam')}};
}
const rows=(DB,uid)=>Object.fromEntries(['jabs','plans','planned_jabs','vials','occurrence_overrides'].map(table=>[table,DB.sqlite.prepare(`SELECT count(*) n FROM ${table} WHERE user_id=?`).get(uid).n]));

test('dose-enable-1: the switch is on and the app sends X-Peakfade-Capabilities: combination-1 on every /api call',async()=>{
  assert.equal(COMBINATION_ENABLED,true);
  assert.equal(CAPABILITY_HEADER,'X-Peakfade-Capabilities');assert.equal(APP_CAPABILITIES,'combination-1');assert.equal(APP_CAPABILITIES,APP_CAPABILITY);
  const seen=[];
  const fetch=async(url,init)=>{seen.push([url,init.headers]);return new Response(JSON.stringify({view_context:{id:'self'}}),{headers:{'Content-Type':'application/json'}});};
  const client=createApiClient({fetch});
  await client.api('bootstrap');await client.api('jabs','POST',{dose:1});
  await client.api('plans/plan','PUT',{plan:{}},{context:'coach:'+'0'.repeat(8)+'-0000-4000-8000-'+'0'.repeat(12),writeHeaders:{'X-Peakfade-Version':'v'}});
  await client.api('export/data.json','GET',undefined,{download:true});
  client.offline();assert.equal(await client.recover(),true);
  await createActivityReporter({fetch})();
  assert.equal(seen.length,6,'bootstrap, a write, a coach write, a download, the offline check and the activity read');
  for(const [url,headers] of seen){assert.match(url,/^\/api\//);assert.equal(headers[CAPABILITY_HEADER],'combination-1',url);}
  assert.equal(seen[2][1]['X-Peakfade-Context'].slice(0,6),'coach:');assert.equal(seen[2][1]['X-Peakfade-Version'],'v','the other headers stay');
  // The Worker reads the same token, also in a list; any other value is a window from before it.
  const request=value=>new Request('https://peakfade.test/api/bootstrap',{headers:value===undefined?{}:{[CAPABILITY_HEADER]:value}});
  for(const value of ['combination-1','reports-2, combination-1','combination-1,other'])assert.equal(capableClient(request(value)),true,value);
  for(const value of [undefined,'','combination','combination-2','combination-10','Combination-1'])assert.equal(capableClient(request(value)),false,String(value));
  // What a write names: a dose, supply or new plan, a plan edit or a logged dose; never a custom medicine or another product.
  for(const body of [{medication_id:'glemway'},{medication_id:'cagrisema'},{plan:{medication_id:'glemway'}},{jab:{medication_id:'cagrisema'}}])assert.equal(namesCombination(body),true,JSON.stringify(body));
  for(const body of [undefined,null,{},{medication_id:'wegovy'},{medication_id:'custom-glemway'},{plan:{medication_id:'semaglutide'}},{jab:{medication_id:['glemway']}},{name:'Glemway'},{medication_id:'toString'}])
    assert.equal(namesCombination(body),false,JSON.stringify(body));
});

test('dose-enable-1: a window without the header gets 409 only for a subject with CagriSema or Glemway records and for writes of either; anyone else is answered as before',async t=>{
  const {DB,call,ok,uid,samPlan,links}=await people(t);
  // Mira has a Glemway dose: every read of her, own or as Cole's shared person, is 409 for an old window.
  for(const path of ['bootstrap','jabs','vials','plans','medications','settings','coach-changes','coach-context','export/data.json','export/supplies.csv']){
    const old=await call('mira',path,{capable:false});assert.deepEqual([old.status,old.body],[409,UPDATE],'mira '+path);
    assert.equal((await call('mira',path)).status,200,'the app reads '+path);
  }
  for(const path of ['bootstrap','jabs','plans'])assert.deepEqual((await call('cole',path,{capable:false,context:links.mira})).body,UPDATE,'coach '+path);
  // Her old window cannot write either, whatever it names; nothing changes.
  const before=rows(DB,uid('mira'));
  for(const [path,method,body] of [['jabs','POST',jab('wegovy','2026-11-30T08:00:00.000Z',2.4)],['sites','POST',{name:'Thigh',position:9}],['plans','POST',weekly('wegovy',2.4)]])
    assert.deepEqual((await call('mira',path,{method,body,capable:false})).body,UPDATE,path);
  assert.deepEqual(rows(DB,uid('mira')),before);
  // Sam has no such record: an old window reads and writes exactly as the app does.
  for(const path of ['bootstrap','jabs','plans','vials','medications','export/data.json','export/jabs.csv','export/supplies.csv']){
    const old=await call('sam',path,{capable:false}),app=await call('sam',path);
    assert.equal(old.status,200,'sam '+path);assert.equal(old.text,app.text,'sam '+path+' is the same bytes');
  }
  for(const path of ['bootstrap','plans']){
    const old=await call('cole',path,{capable:false,context:links.sam}),app=await call('cole',path,{context:links.sam});
    assert.equal(old.status,200,'coach '+path);assert.equal(old.text,app.text,'coach '+path);
  }
  assert.equal((await call('sam','jabs',{method:'POST',body:jab('wegovy','2026-11-30T08:00:00.000Z',2.4),capable:false})).status,201,'a Wegovy dose saves as before');
  // ... but an old window cannot write CagriSema or Glemway, in any shape, for Sam or as his coach; nothing is saved.
  const sam=rows(DB,uid('sam')),occurrence=samPlan.id+':2026-12-02';
  const writes=[['jabs','POST',jab('glemway','2026-11-30T09:00:00.000Z',2.4)],['plans','POST',weekly('cagrisema',1.7)],['plans/'+samPlan.id,'PUT',{plan:weekly('glemway',2.4)}],
    ['add-jab','POST',{jab:jab('glemway','2026-11-30T09:00:00.000Z',2.4)}],['add-jab','POST',{jab:jab('cagrisema','2026-11-30T09:00:00.000Z',1.7),repeat_days:7}],
    ['vials','POST',{type:'Pen',medication_id:'glemway',pens:4,mg_per_pen:2.4}],['occurrences/'+occurrence,'POST',{jab:jab('glemway','2026-11-30T09:00:00.000Z',2.4)}]];
  for(const [path,method,body] of writes)assert.deepEqual((await call('sam',path,{method,body,capable:false})).body,UPDATE,path+' '+JSON.stringify(body).slice(0,40));
  assert.deepEqual((await call('cole','plans',{method:'POST',body:weekly('glemway',2.4),capable:false,context:links.sam})).body,UPDATE,'coach plan');
  assert.deepEqual(rows(DB,uid('sam')),sam);
  assert.equal(DB.sqlite.prepare("SELECT count(*) n FROM jabs WHERE brand_id IN ('cagrisema','glemway') AND user_id=?").get(uid('sam')).n,0);
  // The nearby valid case: the app (with the header) saves the same Glemway dose for Sam; from then on his old windows reload too.
  await ok('sam','jabs','POST',jab('glemway','2026-11-30T09:00:00.000Z',2.4),201);
  assert.deepEqual((await call('sam','bootstrap',{capable:false})).body,UPDATE);
});

test('dose-enable-1: the check does not depend on the switch: rolled back, old windows still reload for such a subject and anyone else is unchanged',async t=>{
  const {DB,uid}=await people(t),off=appOf(DB,{enabled:false});
  assert.deepEqual((await off('mira','bootstrap',{capable:false})).body,UPDATE);
  const old=await off('sam','bootstrap',{capable:false}),app=await off('sam','bootstrap');assert.equal(old.status,200);assert.equal(old.text,app.text);
  // Off, the app's own Glemway write is refused as an unknown medicine (step 2); an old window's gets the reload first.
  const body=jab('glemway','2026-11-30T09:00:00.000Z',2.4);
  assert.deepEqual((await off('sam','jabs',{method:'POST',body})).body,{error:'Medicine not found.',code:'medication_not_found'});
  assert.deepEqual((await off('sam','jabs',{method:'POST',body,capable:false})).body,UPDATE);
  // Mira's saved entries keep their catalog rows off (step 2 catalogFilter): her app still reads both lines.
  const mira=(await off('mira','bootstrap')).body;
  assert.deepEqual(mira.choices.filter(c=>c.components).map(c=>c.id).sort(),['cagrisema','glemway']);
  assert.deepEqual(graphData(mira,NOW,NOW+21*DAY).substances.map(s=>s.id),['semaglutide','cagrilintide']);
  assert.equal(rows(DB,uid('mira')).jabs,2);
});

test('dose-enable-1: an old window shows the 409 with Reload, never as a sign-out; this app knows the code by its catalog sentence',async t=>{
  const {DB}=await people(t),worker=createApp({authenticate:async request=>({email:request.headers.get('X-Test-User')+'@example.test',verified:true}),now:()=>NOW});
  // The client code that handles a non-OK JSON answer is the same before and after this step; only the header is new.
  // Taking the header out gives a window from before it.
  const oldClient=user=>{const states=[];return {states,client:createApiClient({onState:s=>states.push(s),fetch:async(url,init)=>{
    const {[CAPABILITY_HEADER]:capability,...headers}=init.headers;assert.equal(capability,APP_CAPABILITIES);
    return worker.fetch(new Request('https://peakfade.test'+url,{method:init.method,headers:{...headers,'X-Test-User':user},...(init.body?{body:init.body}:{})}),{DB});}})};};
  const mira=oldClient('mira');
  const error=await mira.client.api('bootstrap').then(()=>assert.fail('no refusal'),caught=>caught);
  assert.deepEqual([error.status,error.code,error.message],[409,'app_update_required',UPDATE.error]);
  assert.equal(mira.client.status,'ready');assert.deepEqual(mira.states,[],'not signed out and not offline');
  // The first screen: the message and Reload (app.js renders the load error with errorText).
  const shown=renderLoadError(errorText({code:'unknown_to_an_old_app',message:error.message}));
  assert.ok(shown.includes('<p>Peakfade has been updated. Reload to continue.</p>'),shown);
  assert.match(shown,/<button type="button" data-session-reload>Reload<\/button>/);
  assert.equal(errorText(error,english),UPDATE.error,'this app says the same sentence from its catalog');
  // Sam's old window keeps working, with the catalog the switch now sends.
  const sam=oldClient('sam'),boot=await sam.client.api('bootstrap');
  assert.deepEqual(boot.choices.filter(c=>c.components).map(c=>c.id).sort(),['cagrisema','glemway']);assert.equal(sam.client.status,'ready');
});

// End to end: a made-up switcher with every kind of event at once, read by the app, the report, the API and MCP.
const at=day=>day+'T08:00:00.000Z',E2E_NOW=Date.parse('2026-11-16T12:00:00Z');
async function switcher(t){
  const f=await mcpFixture(t,{combinationEnabled:true}),c=await f.connect({bits:['can_read']}),key=(await f.key()).key;
  const ok=async(path,method='GET',body,status=200)=>{const r=await f.mutate(path,method,body);assert.equal(r.status,status,`${path}: ${JSON.stringify(r.body)}`);return r.body;};
  // The fixture's Ozempic dose and plan go, so semaglutide comes only from Wegovy and then Glemway.
  f.db.sqlite.exec("DELETE FROM jabs WHERE id='dose';DELETE FROM plans WHERE id='plan'");
  for(const day of ['2026-10-12','2026-10-19','2026-10-26'])await ok('jabs','POST',jab('wegovy',at(day),2.4,{site_id:'site'}),201);
  // Glemway 2.4 mg/2.4 mg weekly on Mondays at 09:00 from 2 Nov: two doses logged from the plan with one carton's pens, today's
  // skipped, next week's moved to Tuesday evening. Mounjaro 5 mg at the same instant as the second Glemway dose.
  const plan=await ok('plans','POST',{...weekly('glemway',2.4),start_date:'2026-11-02'},201);
  const pen=await ok('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR'},201);
  for(const day of ['2026-11-02','2026-11-09'])await ok(`occurrences/${plan.id}:${day}`,'POST',{jab:jab('glemway',at(day),2.4,{site_id:'site',vial_id:pen.id})},201);
  await ok('jabs','POST',jab('mounjaro',at('2026-11-09'),5,{site_id:'site'}),201);
  await ok(`occurrences/${plan.id}:2026-11-16`,'PUT',{action:'skip'});
  await ok(`occurrences/${plan.id}:2026-11-23`,'PUT',{action:'move',date:'2026-11-24',time:'18:00'});
  await ok('medications/cagrilintide','PUT',{halfLife:150,tmax:48,F:0.82});
  return {f,c,key,ok,plan,pen};
}
const close=(a,b,places=9)=>Math.abs(a-b)<=10**-places*Math.max(1,Math.abs(b));
const byId=list=>Array.isArray(list)?Object.fromEntries(list.map(row=>[row.medication_id,row])):list??{};
async function surfaces({f,c,key},{app,api,mcp}){
  const data=(await app('bootstrap')).body,g=graphData(data,E2E_NOW,E2E_NOW+UPCOMING_DAYS*DAY),report=reportModel(data,{period:'4w'},E2E_NOW);
  const read=async path=>{const r=await api('/v1/subjects/self/'+path,key);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;};
  const snap=await read('snapshot'),period=await read('period?from=2026-11-02&to=2026-11-16');
  const pages=await allPages(mcp,c.access_token,'get_period_insight',{from:'2026-11-02',to:'2026-11-16',include:['estimates']}),mcpDays=pages.flatMap(p=>decodeCompact(p).data.days);
  const now=decodeCompact((await allPages(mcp,c.access_token,'get_daily_insight',{include:['estimates'],context_days:1}))[0]).data.level_now;
  const instants=[[E2E_NOW,byId(snap.level_now),byId(now)],...period.days.filter(d=>d.estimate_at).map(d=>[Date.parse(d.estimate_at),byId(d.medication_context),byId(mcpDays.find(m=>m.day===d.day)?.estimates)])];
  return {data,g,report,snap,instants};
}
function agree({g,data,report,instants},label){
  const ids=g.substances.map(s=>s.id);
  assert.deepEqual(ids,['semaglutide','cagrilintide','tirzepatide'],label);
  assert.deepEqual(report.levels.map(l=>l.key),ids,label+': the report has the same three lines');
  let compared=0;
  for(const [time,api,mcp] of instants)for(const s of g.substances){
    const app=phaseAt(g.jabs,g.planned,s,time,data.settings),line=report.levels.find(l=>l.key===s.id),e=api[s.id]?.estimate,m=mcp[s.id];
    if(!app){assert.equal(e,null,`${label} ${s.id} ${new Date(time).toISOString()}`);continue;}
    const where=`${label} ${s.id} at ${new Date(time).toISOString()}`;
    assert.ok(close(e.amount_mg,app.level),where+' API');assert.ok(close(e.percent_of_app_peak,app.percent),where+' API %');assert.ok(close(e.latest_dose_percent,app.latestJabPercent),where+' API latest %');
    assert.equal(e.phase,app.phase,where+' phase');
    assert.ok(close(levelAt(line.jabs,line.key,time,line.substance),app.level),where+' report');
    assert.equal(m.amount_mg,Number(e.amount_mg.toFixed(2)),where+' MCP');
    const percents=[Number(e.percent_of_app_peak.toFixed(0)),Number(e.latest_dose_percent.toFixed(0))];
    assert.deepEqual(m.percent_of_both_peaks!==undefined?[m.percent_of_both_peaks,m.percent_of_both_peaks]:[m.percent_of_app_peak,m.latest_dose_percent],percents,where+' MCP %');
    compared++;
  }
  // The report's own figures for now are the app's.
  for(const line of report.levels){const app=phaseAt(g.jabs,g.planned,g.substances.find(s=>s.id===line.key),E2E_NOW,data.settings);assert.ok(close(line.level,app.level),label+' report now '+line.key);assert.ok(close(line.percent,app.latestJabPercent),label+' report % '+line.key);}
  return compared;
}

test('dose-enable-1: end to end with both switches: skipped and moved doses, a linked pen, a cagrilintide override and an unrelated dose at the same instant; app, report, API and MCP agree',async t=>{
  const s=await switcher(t),{f}=s;
  const on=await surfaces(s,{app:path=>f.mutate(path,'GET'),api:f.call,mcp:f});
  assert.ok(agree(on,'on')>=30);
  // The facts behind it: one marker per injection, two lines from the shared Glemway doses, the override on cagrilintide only.
  const glemway=on.data.jabs.filter(j=>j.brand_id==='glemway');assert.equal(glemway.length,2);assert.ok(glemway.every(j=>j.vial_id===s.pen.id));
  assert.deepEqual(on.g.substances.map(x=>[x.id,x.name]),[['semaglutide','Semaglutide (CagriSema)'],['cagrilintide','Cagrilintide (CagriSema)'],['tirzepatide','Tirzepatide']]);
  assert.deepEqual(on.g.substances.map(x=>[x.halfLife,x.overridden]),[[168,true],[150,true],[132,false]],'the fixture overrides semaglutide; this test, cagrilintide');
  assert.deepEqual(on.data.occurrence_overrides.filter(o=>o.plan_id===s.plan.id).map(o=>[o.original_date,o.status]).sort(),[['2026-11-02','done'],['2026-11-09','done'],['2026-11-16','skipped'],['2026-11-23','planned']]);
  const glemwayAt=Date.parse(at('2026-11-09')),same=on.g.jabs.filter(j=>j.at===glemwayAt);
  assert.deepEqual(same.map(j=>j.substance).sort(),['cagrilintide','semaglutide','tirzepatide'],'three contributions, two injections, at one instant');
  const level=on.snap.level_now.find(r=>r.medication_id==='tirzepatide');assert.ok(close(level.estimate.amount_mg,levelAt([{at:glemwayAt,dose:5,substance:'tirzepatide'}],'tirzepatide',E2E_NOW,{halfLife:132,tmax:24,F:0.8})),'Mounjaro is its own line, alone');
  const next=on.snap.next_planned_occurrences.find(o=>o.plan_id===s.plan.id);assert.deepEqual([next.original_date,next.scheduled_at],['2026-11-23','2026-11-24T17:00:00.000Z'],'the moved dose is next');
  // The pen: 4 pens, 2 used by the linked doses.
  const carton=(await f.call('/v1/subjects/self/records/supplies',s.key)).body.data.find(v=>v.id===s.pen.id);
  assert.deepEqual([carton.pens,carton.mg_per_pen,carton.components.map(x=>x.substance_id)],[4,2.4,['semaglutide','cagrilintide']]);
  // Rolled back (switch off) on the same data: the same values everywhere, at the same instants.
  const app=appOf(f.db,{now:E2E_NOW,enabled:false}),reader=createApiReader({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:false});
  const router=createOAuth({enabled:true,now:f.now,mutate:mutateRecord,combinationEnabled:false});
  // dose-enable-1c: MCP for the off pass, its own mcp, rpc and tool on the switch-off router, as mcp-fixtures.mjs builds them
  // (allPages calls tool, so replacing mcp alone left the fixture's switch-on router in use). Every call is counted.
  let offCalls=0;
  const send=(access,options={})=>{offCalls++;return router(new Request('https://api.peakfade.com/mcp',{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',Authorization:'Bearer '+access,...options.headers},body:options.body}),{...f.env,AUTH_MODE:'own'}).then(async r=>{const text=await r.text();return {status:r.status,text,body:JSON.parse(text),headers:r.headers};});};
  const rpc=(access,method,params={},{modern=false}={})=>send(access,{body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:{...params,...(modern?{_meta:modernMeta}:{})}}),
    headers:{Accept:'application/json, text/event-stream',...(modern?{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':method,...(method==='tools/call'?{'Mcp-Name':params.name}:{})}:{})}});
  const offMcp={...f,mcp:send,rpc,tool:(access,name,args={},options={})=>rpc(access,'tools/call',{name,arguments:args},options)};
  // The off pass fails if its MCP ever runs with the switch on: that router's tools/list must not offer the switch-only pen
  // fields (P29 a), which the fixture's switch-on router does offer.
  const listed=async mcp=>{const r=await mcp.rpc(s.c.access_token,'tools/list',{},{modern:true});assert.equal(r.status,200,r.text);return JSON.stringify(r.body.result.tools);};
  assert.match(await listed(f),/"mg_per_pen"/,'on: the switch-on tools/list offers the pen fields');
  assert.doesNotMatch(await listed(offMcp),/"mg_per_pen"|"pens"/,'off: the MCP router of the off pass has the switch off');
  const before=offCalls;
  const off=await surfaces(s,{app:path=>app('owner',path),api:async(path,key)=>{const r=await reader(new Request('https://api.peakfade.com'+path,{headers:{Authorization:'Bearer '+key}}),f.env);return {status:r.status,body:await r.json()};},
    mcp:offMcp});
  assert.ok(offCalls-before>=2,'the off pass read MCP through the switch-off router');
  assert.ok(agree(off,'off')>=30);
  for(const [i,[,api]] of off.instants.entries())for(const id of ['semaglutide','cagrilintide','tirzepatide']){
    const a=api[id]?.estimate,b=on.instants[i][1][id]?.estimate;assert.equal(a?.amount_mg,b?.amount_mg,id+' amount on and off');assert.equal(a?.percent_of_app_peak,b?.percent_of_app_peak,id+' % on and off');
  }
});

test('dose-enable-1: oral, custom, tirzepatide and retatrutide accounts read the same with the switch on as off',async t=>{
  const DB=database();t.after(()=>DB.close());const on=appOf(DB,{now:E2E_NOW}),off=appOf(DB,{now:E2E_NOW,enabled:false});
  const ok=async(path,method,body,status)=>{const r=await on('ana',path,{method,body});assert.equal(r.status,status,path+' '+r.text);return r.body;};
  await ok('settings','PUT',{timezone:ZONE,time_format:'24'},200);
  const custom=await ok('medications','POST',{name:'Own peptide',route:'Injection',halfLife:100,tmax:12,F:0.9},201);
  const tablet={...jab('rybelsus','',3),site_id:null};
  for(const [i,day] of ['2026-10-26','2026-11-02','2026-11-09','2026-11-16'].entries()){
    await ok('jabs','POST',jab('mounjaro',at(day),5),201);await ok('jabs','POST',jab('retatrutide',day+'T09:00:00.000Z',4),201);
    await ok('jabs','POST',jab(custom.id,day+'T10:00:00.000Z',1+i),201);await ok('jabs','POST',{...tablet,occurred_at:day+'T06:00:00.000Z'},201);
  }
  await ok('plans','POST',{...weekly('zepbound',7.5),start_date:'2026-11-23'},201);
  const read=async app=>{const data=(await app('ana','bootstrap')).body,g=graphData(data,E2E_NOW,E2E_NOW+UPCOMING_DAYS*DAY);
    return {data,lines:g.substances.map(s=>[s.id,s.name,phaseAt(g.jabs,g.planned,s,E2E_NOW,data.settings)]),report:reportModel(data,{period:'4w'},E2E_NOW)};};
  const a=await read(on),b=await read(off);
  assert.deepEqual(a.lines.map(l=>l[0]).sort(),['retatrutide','semaglutide-oral',custom.id,'tirzepatide'].sort());
  assert.equal(JSON.stringify(a.lines),JSON.stringify(b.lines),'the graph lines and Now cards');
  const levels=r=>JSON.stringify(r.levels.map(({key,label,level,percent,average,highest,lowest,points})=>({key,label,level,percent,average,highest,lowest,points})));
  assert.equal(levels(a.report),levels(b.report),'the report');
  assert.equal(JSON.stringify(a.report.groups),JSON.stringify(b.report.groups));assert.equal(JSON.stringify(a.report.counts),JSON.stringify(b.report.counts));
  // The bootstrap differs only by the two catalog entries and cagrilintide the switch adds.
  const rest=data=>JSON.stringify({...data,choices:data.choices.filter(c=>!c.components),substances:data.substances.filter(s=>s.id!=='cagrilintide')});
  assert.equal(rest(a.data),rest(b.data));
  // A header-less window reads this account exactly as the app does, on and off.
  for(const app of [on,off])assert.equal((await app('ana','bootstrap',{capable:false})).text,(await app('ana','bootstrap')).text);
});

// P29 a (Daniel 64053) and P30 a: MCP save_record supplies take pens and mg_per_pen for CagriSema and Glemway; a supply has one
// price, for the whole record.
const tool=(name,tools)=>tools.find(t=>t.name===name);
test('dose-enable-1 (P29 a): the switch-on save_record schemas take pens and mg_per_pen only with CagriSema or Glemway; off, never',()=>{
  const key=intent(),create=record=>({type:'supplies',action:'create',record,idempotency_key:key}),update=record=>({type:'supplies',action:'update',id:'pen',record,expected_version:'v',idempotency_key:key});
  const schemas={offValidation:tool('save_record',MCP_VALIDATION_TOOLS).inputSchema,offListed:tool('save_record',MCP_TOOLS).inputSchema,
    onValidation:tool('save_record',MCP_COMBINATION_VALIDATION_TOOLS).inputSchema,onListed:tool('save_record',MCP_TOOLS_COMBINATION).inputSchema};
  const accepted=value=>Object.fromEntries(Object.entries(schemas).map(([name,schema])=>[name,schemaAccepts(schema,value)]));
  const carton={type:'Pen',name:'Carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR'};
  for(const value of [create(carton),create({...carton,medication_id:'cagrisema',pens:1,mg_per_pen:0.25}),create({type:'Pen',medication_id:'glemway',pens:100,mg_per_pen:2.4,how_many:2}),update(carton),update({...carton,active:0})])
    assert.deepEqual(accepted(value),{offValidation:false,offListed:false,onValidation:true,onListed:true},JSON.stringify(value.record));
  // Negative controls: either pen field with another medicine, a custom one, none or null, refused by both schemas; out of
  // range, refused by the validation schema (the listed one states types only, as for every field); an update with how_many.
  const others=[{...carton,medication_id:'wegovy'},{...carton,medication_id:'custom'},{type:'Other',name:'Swabs',pieces:10,pens:1},{...carton,medication_id:null},
    {type:'Pen',medication_id:'wegovy',total_mg:9.6,total_ml:3,mg_per_pen:2.4},{type:'Pen',medication_id:'mounjaro',total_mg:10,total_ml:2,pens:4}];
  for(const record of others)assert.deepEqual(accepted(create(record)),{offValidation:false,offListed:false,onValidation:false,onListed:false},JSON.stringify(record));
  for(const record of [{...carton,pens:0},{...carton,pens:101},{...carton,pens:1.5},{...carton,mg_per_pen:0},{...carton,mg_per_pen:1001}])
    assert.equal(accepted(create(record)).onValidation,false,JSON.stringify(record));
  assert.equal(accepted(update({...carton,how_many:2})).onValidation,false);
  // The type and the totals are the REST rule's (logs-api.js): these pass the schemas and are refused there (next test).
  for(const record of [{...carton,type:'Vial'},{...carton,total_mg:9.6},{type:'Pen',medication_id:'glemway',pens:4}])assert.equal(accepted(create(record)).onValidation,true,JSON.stringify(record));
  // Every other supply reads as before, on and off; a CagriSema or Glemway supply without pens is the REST rule's to refuse.
  for(const record of [{type:'Pen',medication_id:'wegovy',total_mg:9.6,total_ml:3,price:'90.00',currency:'EUR'},{type:'Other',name:'Swabs',pieces:10},{type:'Pack',medication_id:'rybelsus',tablets_per_pack:30,mg_per_tablet:3},{type:'Pen',medication_id:'glemway',total_mg:9.6,total_ml:3}])
    assert.deepEqual(accepted(create(record)),{offValidation:true,offListed:true,onValidation:true,onListed:true},JSON.stringify(record));
  // The text: one note on save_record and the corrected price description, which the listed schema leaves out as before.
  const saveRecord=tool('save_record',MCP_TOOLS_COMBINATION).description;
  assert.ok(saveRecord.endsWith(" CagriSema and Glemway: dose is the amount of each ingredient, sent with dose_basis per_component; a supply is pens and mg_per_pen, priced for all its pens."));
  assert.equal(COMBINATION_TOOL_NOTES.save_record," CagriSema and Glemway: dose is the amount of each ingredient, sent with dose_basis per_component; a supply is pens and mg_per_pen, priced for all its pens.");
  // The listed schema: the two fields, typed, and the rule that names the two products.
  const listed=JSON.stringify(schemas.onListed);
  assert.ok(listed.includes('"anyOf":[{"properties":{"pens":{"not":{}},"mg_per_pen":{"not":{}}}},{"properties":{"medication_id":{"enum":["cagrisema","glemway"]}},"required":["medication_id"]}]'),listed.slice(0,200));
  const prices=JSON.stringify(schemas.onValidation).match(/"description":"Optional positive price[^"]*"/g);
  assert.deepEqual([...new Set(prices)],['"description":"Optional positive price for the whole record (all its pens for CagriSema and Glemway), with up to two decimals (dot or comma)."']);
  assert.match(JSON.stringify(schemas.offValidation),/Optional positive price per pen, vial or pack, with up to two decimals \(dot or comma\)\./,'off, the text is the one served before');
  assert.doesNotMatch(JSON.stringify([schemas.offValidation,schemas.offListed]),/pens|mg_per_pen/);
});

test('dose-enable-1 (P29 a): MCP saves a Glemway carton as pens and one price, as the app does; a Wegovy pen with pens is refused',async t=>{
  const f=await mcpFixture(t,{combinationEnabled:true}),c=await f.connect({bits:['can_read','can_write']}),key=(await f.key('owner',{can_write:true})).key;
  const call=args=>f.tool(c.access_token,'save_record',{...args,idempotency_key:intent()});
  const carton={type:'Pen',name:'Carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,price:'200.00',currency:'EUR'};
  const saved=await call({type:'supplies',action:'create',record:carton});assert.equal(saved.body.result?.isError,false,saved.text);
  assert.deepEqual({...f.db.sqlite.prepare("SELECT type,brand_id,pens,mg_per_pen,total_mg,total_ml,price,currency FROM vials WHERE brand_id='glemway'").get()},
    {type:'Pen',brand_id:'glemway',pens:4,mg_per_pen:2.4,total_mg:9.6,total_ml:3,price:'200.00',currency:'EUR'});
  // The owner sees the price per pen (logs.js penFacts: price / pens), the one record's price.
  const boot=(await f.mutate('bootstrap','GET')).body,pen=boot.vials.find(v=>v.brand_id==='glemway');assert.equal(Number(pen.price)/pen.pens,50);
  // Negative controls: MCP refuses the pen fields with Wegovy at its schema; REST refuses them with its own rule.
  const wegovy=await call({type:'supplies',action:'create',record:{...carton,medication_id:'wegovy'}});
  assert.deepEqual([wegovy.body.error?.code,wegovy.body.error?.message],[-32602,'Arguments do not match the tool schema'],wegovy.text);
  const rest=await f.save(key,'records/supplies',{...carton,medication_id:'wegovy'});assert.deepEqual([rest.status,rest.body.error.code],[422,'invalid_value'],JSON.stringify(rest.body));
  const app=await f.mutate('vials','POST',{...carton,medication_id:'wegovy'});assert.deepEqual(app.body,{error:'Pens and a strength per pen apply only to CagriSema and Glemway.',code:'pens_combination_only'});
  // A Glemway Vial passes the schema and is refused by the shared rule, as the app's own write is.
  const vial=await call({type:'supplies',action:'create',record:{...carton,type:'Vial'}});
  assert.deepEqual([vial.body.result?.isError,vial.body.result?.structuredContent?.error?.code],[true,'invalid_value'],vial.text);
  assert.equal((await f.mutate('vials','POST',{...carton,type:'Vial'})).body.code,'combination_pen_type');
  assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM vials WHERE brand_id='wegovy'").get().n,0);
  // Off, the pen fields are not in the tool at all.
  const g=await mcpFixture(t),d=await g.connect({bits:['can_read','can_write']});
  const off=await g.tool(d.access_token,'save_record',{type:'supplies',action:'create',record:carton,idempotency_key:intent()});assert.equal(off.body.error?.code,-32602,off.text);
});

// P31 a (Daniel 64053): the change history names a pen supply's pens and strength per pen and never shows its summed totals.
test('dose-enable-1 (P31 a): the change history labels pens and strength per pen and hides a pen supply\'s totals; other supplies keep theirs',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),key=(await f.key('owner',{can_write:true})).key;
  const save=async(path,body,options)=>{const r=await f.save(key,path,body,options);assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
  await save('records/supplies',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4});
  const carton=f.db.sqlite.prepare("SELECT id FROM vials WHERE brand_id='glemway'").get();
  await save('records/supplies/'+carton.id,{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4},{method:'PUT',token:await f.version(key)});
  await save('records/supplies',{type:'Pen',name:'Wegovy pen',medication_id:'wegovy',total_mg:9.6,total_ml:3});
  const changes=(await f.mutate('coach-changes?limit=10','GET')).body,boot=(await f.mutate('bootstrap','GET')).body;
  const supplies=changes.events.filter(e=>e.entity_kind==='supplies');assert.equal(supplies.length,3);
  const facts=(data,event)=>{const html=historyPanel({...data,change_history:{events:[event],first_page:1}});return [...html.matchAll(/<dt>([^<]*)<\/dt><dd class="notes">([^<]*)<\/dd>/g)].map(m=>[m[1],m[2]]);};
  // The three events share one instant, so they are found by their supply and action, not by their order.
  const event=(own,action)=>supplies.find(e=>(e.entity_id===carton.id)===own&&e.action===action);
  const created=event(true,'created'),edited=event(true,'edited'),wegovy=event(false,'created');
  for(const data of [boot,{...boot,view_context:{id:'coach:x',can_plan:true}}]){
    const made=facts(data,created),changed=facts(data,edited),other=facts(data,wegovy);
    assert.deepEqual(made.filter(([name])=>/pens|Strength|Total/.test(name)),[['Number of pens','4'],['Strength per pen (mg)','2.4/2.4']],JSON.stringify(made));
    // The edit carries only what changed: the pens; its totals (9.6 to 7.199999999999999 mg, 3 to 2.25 mL) are not shown.
    assert.deepEqual(changed,[['Number of pens','4'],['Number of pens','3']]);
    for(const row of [...made,...changed])assert.doesNotMatch(row.join(' '),/Total|9\.6|7\.2|7\.199|2\.25/);
    assert.deepEqual(other.filter(([name])=>/Total|pens|Strength/.test(name)),[['Total medicine (mg)','9.6'],['Total fluid (mL)','3']],'a Wegovy pen keeps its totals');
  }
  // dose-enable-1b: the history reads the total rounded; the stored audit keeps the exact product.
  assert.equal(JSON.parse(edited.after_json).total_mg,7.2,'the total the history hides, as read');
  assert.equal(JSON.parse(f.db.sqlite.prepare("SELECT after_json FROM api_health_audit WHERE entity_id=? AND action='edited'").get(carton.id).after_json).total_mg,7.199999999999999,'as stored');
});

// Daniel 34b: the pen total in downloads is rounded: 3 pens of 2.4 mg read 7.2 in every download that shows it.
test('dose-enable-1: every download shows a pen supply\'s total rounded (7.2, never 7.199999999999999); other totals are unchanged',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),own=(await f.key('owner',{can_write:true})).key,link=f.link(),coach=(await f.key('coach',{people:['coach:'+link]})).key;
  const carton=(await f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4})).body;
  await f.mutate('vials','POST',{type:'Pack',name:'Tablets',medication_id:'rybelsus',tablets_per_pack:28,mg_per_tablet:0.1});
  assert.equal(f.db.sqlite.prepare('SELECT total_mg FROM vials WHERE id=?').get(carton.id).total_mg,7.199999999999999,'stored exactly as pens x mg_per_pen (0041)');
  const raw=appOf(f.db,{now:f.now()});
  const owner=async path=>{const r=await raw('owner',path);assert.equal(r.status,200,path);return r.text;};
  const api=async(path,credential=own)=>{const r=await f.call(path,credential);assert.equal(r.status,200,path+' '+JSON.stringify(r.body));return r.body;};
  const texts={'data.json':await owner('export/data.json'),'supplies.csv':await owner('export/supplies.csv'),
    'API json':JSON.stringify(await api('/v1/subjects/self/exports/json')),'API supplies.csv':(await api('/v1/subjects/self/exports/supplies.csv')).data.content,
    'shared json':JSON.stringify(await api('/v1/subjects/coach:'+link+'/exports/json',coach))};
  for(const [name,text] of Object.entries(texts)){assert.doesNotMatch(text,/7\.199999/,name);assert.match(text,/7\.2\b/,name);}
  assert.equal(JSON.parse(texts['data.json']).tables.vials.find(v=>v.id===carton.id).total_mg,7.2);
  assert.match(texts['supplies.csv'],new RegExp(`"${carton.id}","Pen","glemway","","CagriSema","Glemway","Glemway carton","7.2","2.25","3","2.4"`));
  assert.equal(JSON.parse(texts['shared json']).data.content.tables.vials.find(v=>v.id===carton.id).total_mg,7.2);
  // A pack's float total (28 x 0.1) is another product's and stays as before.
  assert.match(texts['supplies.csv'],/"Tablets","2\.8000000000000003"/);
});

test('dose-enable-1: MCP export_records shows the pen total rounded, compact and as CSV',async t=>{
  const f=await mcpFixture(t,{combinationEnabled:true}),c=await f.connect({bits:['can_read']});
  const carton=(await f.mutate('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:3,mg_per_pen:2.4})).body;assert.ok(carton.id);
  for(const format of ['compact','supplies.csv']){
    const pages=await allPages(f,c.access_token,'export_records',{format}),text=JSON.stringify(pages);
    assert.doesNotMatch(text,/7\.199999/,format);assert.match(text,/7\.2\b/,format);
  }
});
